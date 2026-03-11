import axios, { AxiosInstance } from 'axios';

export interface AutoTranslateServiceOptions {
    apiURL: string;
    apiKey?: string;
    maxBatchSize?: number;
    ttlSeconds?: number;
}

export class AutoTranslateService {
    private client: AxiosInstance;
    private cache: Map<string, string>;
    private maxBatchSize: number;
    private apiKey: string;

    constructor(options: AutoTranslateServiceOptions) {
        this.cache = new Map<string, string>();
        this.maxBatchSize = options.maxBatchSize || 40;
        this.apiKey = options.apiKey || '';
        this.client = axios.create({
            baseURL: options.apiURL,
            timeout: 30000,
        });
    }

    public async translate(
        text: string,
        targetLang: string,
        sourceLang = 'auto'
    ): Promise<string> {
        const results = await this.translateBatch([text], targetLang, sourceLang);
        return results.translatedTexts[0] || text;
    }

    public async translateBatch(
        texts: string[],
        targetLang: string,
        sourceLang = 'auto'
    ): Promise<{ translatedTexts: string[]; degraded: boolean }> {
        if (!texts || texts.length === 0 || !targetLang || targetLang === 'en') {
            return { translatedTexts: texts, degraded: false };
        }

        const results: string[] = [...texts];
        let degraded = false;
        const missingByKey = new Map<string, { text: string; indices: number[] }>();

        texts.forEach((text, index) => {
            const cleanText = text.trim();
            if (!cleanText || !this.shouldTranslate(cleanText)) return;
            const cacheKey = `${sourceLang}:${targetLang}:${cleanText}`;
            const cached = this.cache.get(cacheKey);
            if (cached !== undefined) results[index] = cached;
            else {
                const existing = missingByKey.get(cacheKey);
                if (existing) existing.indices.push(index);
                else missingByKey.set(cacheKey, { text, indices: [index] });
            }
        });

        const missingEntries = Array.from(missingByKey.entries());
        if (missingEntries.length === 0) return { translatedTexts: results, degraded: false };

        for (let i = 0; i < missingEntries.length; i += this.maxBatchSize) {
            const chunk = missingEntries.slice(i, i + this.maxBatchSize);
            const payloadTexts = chunk.map(([, data]) => data.text);
            try {
                const translatedValues = await this.callTranslationAPI(payloadTexts, sourceLang, targetLang);
                console.log(`[AutoTranslateService] Successfully translated ${payloadTexts.length} items to '${targetLang}'`);
                chunk.forEach(([cacheKey, data], index) => {
                    const translated = translatedValues[index] ?? data.text;
                    this.cache.set(cacheKey, translated);
                    data.indices.forEach((targetIndex) => { results[targetIndex] = translated; });
                });
            } catch (err: any) {
                degraded = true;
                console.error(`[AutoTranslateService] Batch translation failed for chunk starting with "${payloadTexts[0]?.slice(0, 20)}...":`, err.message);
                chunk.forEach(([, data]) => {
                    data.indices.forEach((targetIndex) => { results[targetIndex] = data.text; });
                });
            }
        }
        return { translatedTexts: results, degraded };
    }

    private async callTranslationAPI(texts: string[], sourceLang: string, targetLang: string): Promise<string[]> {
        const response = await this.client.post('/translate', { q: texts, source: sourceLang, target: targetLang, format: 'text', api_key: this.apiKey });
        const responseValues = response.data?.translatedText;
        if (Array.isArray(responseValues)) return responseValues;
        if (typeof responseValues === 'string' && texts.length === 1) return [responseValues];
        return texts;
    }

    private shouldTranslate(text: string): boolean {
        if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(text)) return false;
        if (!/[A-Za-z\u00C0-\u024F]/.test(text)) return false;
        return true;
    }
}
