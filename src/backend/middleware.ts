import { Request, Response, Router } from 'express';
import { AutoTranslateService, AutoTranslateServiceOptions } from './AutoTranslateService';

export const createAutoTranslateMiddleware = (options: AutoTranslateServiceOptions) => {
    const service = new AutoTranslateService(options);
    const router = Router();

    router.post('/translate', async (req: Request, res: Response) => {
        try {
            const { text, texts, targetLang, sourceLang = 'en' } = req.body;
            if (!targetLang) { res.status(400).json({ error: 'Missing targetLang' }); return; }
            if (texts && Array.isArray(texts)) {
                const result = await service.translateBatch(texts, targetLang, sourceLang);
                res.json(result);
                return;
            }
            if (text && typeof text === 'string') {
                const result = await service.translate(text, targetLang, sourceLang);
                res.json({ translatedText: result, degraded: false });
                return;
            }
            res.status(400).json({ error: 'Missing text or texts array' });
        } catch (error: any) {
            console.error('[AutoTranslateMiddleware] Error:', error.message);
            res.status(500).json({ error: 'Internal Server Error' });
        }
    });
    return router;
};
