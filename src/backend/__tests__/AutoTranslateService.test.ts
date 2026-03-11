import { AutoTranslateService } from '../AutoTranslateService';
import axios from 'axios';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('AutoTranslateService', () => {
    let service: AutoTranslateService;
    let mockPost: jest.Mock;

    beforeEach(() => {
        mockPost = jest.fn();
        mockedAxios.create.mockReturnValue({
            post: mockPost
        } as any);

        service = new AutoTranslateService({
            apiURL: 'https://test-api.com',
            maxBatchSize: 2
        });
        jest.clearAllMocks();
    });

    it('should filter non-translatable text', async () => {
        const input = ['12:30', '!!!', 'Hello'];
        mockPost.mockResolvedValueOnce({
            data: { translatedText: ['Hola'] }
        });

        const result = await service.translateBatch(input, 'es');

        expect(mockPost).toHaveBeenCalledTimes(1);
        expect(mockPost).toHaveBeenCalledWith('/translate', expect.objectContaining({
            q: ['Hello']
        }));

        expect(result.translatedTexts).toEqual(['12:30', '!!!', 'Hola']);
    });

    it('should use in-memory cache', async () => {
        mockPost.mockResolvedValueOnce({
            data: { translatedText: ['Hola'] }
        });

        await service.translate('Hello', 'es');
        expect(mockPost).toHaveBeenCalledTimes(1);

        const result = await service.translate('Hello', 'es');
        expect(mockPost).toHaveBeenCalledTimes(1); // Still 1
        expect(result).toBe('Hola');
    });

    it('should split requests into batches', async () => {
        mockPost
            .mockResolvedValueOnce({ data: { translatedText: ['Uno', 'Dos'] } })
            .mockResolvedValueOnce({ data: { translatedText: ['Tres'] } });

        const input = ['One', 'Two', 'Three'];
        const result = await service.translateBatch(input, 'es');

        expect(mockPost).toHaveBeenCalledTimes(2);
        expect(result.translatedTexts).toEqual(['Uno', 'Dos', 'Tres']);
    });

    it('should handle API errors gracefully', async () => {
        mockPost.mockRejectedValue(new Error('API Error'));

        const input = ['Hello'];
        const result = await service.translateBatch(input, 'es');

        expect(result.degraded).toBe(true);
        expect(result.translatedTexts).toEqual(['Hello']);
    });
});
