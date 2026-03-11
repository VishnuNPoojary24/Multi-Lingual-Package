import React from 'react';
import { useAutoTranslateContext } from './AutoTranslateContext';
import { useAutoTranslate } from './useAutoTranslate';
import { Globe } from 'lucide-react';

export interface LanguageOption {
    value: string;
    label: string;
}

interface TranslationWidgetProps {
    languages?: LanguageOption[];
    style?: React.CSSProperties;
    className?: string;
}

const defaultLanguages: LanguageOption[] = [
    { value: 'en', label: 'English' },
    { value: 'es', label: 'Spanish' },
    { value: 'fr', label: 'French' },
    { value: 'ja', label: 'Japanese' },
    { value: 'de', label: 'German' },
    { value: 'it', label: 'Italian' },
    { value: 'pt', label: 'Portuguese' },
];

export const TranslationWidget: React.FC<TranslationWidgetProps> = ({
    languages = defaultLanguages,
    style,
    className
}) => {
    const { language, setLanguage } = useAutoTranslateContext();

    // Activate the translation hook
    useAutoTranslate();

    const containerStyle: React.CSSProperties = {
        position: 'fixed',
        bottom: '20px',
        right: '20px',
        backgroundColor: '#fff',
        border: '1px solid #e2e8f0',
        borderRadius: '12px',
        padding: '12px',
        boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05)',
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        minWidth: '160px',
        ...style
    };

    const labelStyle: React.CSSProperties = {
        fontSize: '12px',
        fontWeight: 600,
        color: '#64748b',
        display: 'flex',
        alignItems: 'center',
        gap: '6px'
    };

    const selectStyle: React.CSSProperties = {
        padding: '8px',
        borderRadius: '6px',
        border: '1px solid #cbd5e1',
        fontSize: '14px',
        outline: 'none',
        cursor: 'pointer',
        backgroundColor: '#f8fafc'
    };

    return (
        <div style={containerStyle} className={className} data-no-translate="true">
            <label style={labelStyle}>
                <Globe size={14} />
                Translate Page
            </label>
            <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                style={selectStyle}
            >
                {languages.map((lang) => (
                    <option key={lang.value} value={lang.value}>
                        {lang.label}
                    </option>
                ))}
            </select>
        </div>
    );
};
