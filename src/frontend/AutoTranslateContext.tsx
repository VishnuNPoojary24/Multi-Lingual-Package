import React, { createContext, useContext, useState, ReactNode } from 'react';

export interface AutoTranslateConfig {
    apiEndpoint: string;
    tenant: string;
    defaultLanguage?: string;
}

interface AutoTranslateContextType {
    language: string;
    setLanguage: (lang: string) => void;
    config: AutoTranslateConfig;
}

const AutoTranslateContext = createContext<AutoTranslateContextType | undefined>(undefined);

export const AutoTranslateProvider: React.FC<{ config: AutoTranslateConfig; children: ReactNode }> = ({ config, children }) => {
    const [language, setLanguageState] = useState(() => {
        if (typeof window !== 'undefined') {
            return sessionStorage.getItem('autotranslate-language') || config.defaultLanguage || 'en';
        }
        return config.defaultLanguage || 'en';
    });

    const setLanguage = (lang: string) => {
        setLanguageState(lang);
        if (typeof window !== 'undefined') {
            sessionStorage.setItem('autotranslate-language', lang);
        }
    };

    return (
        <AutoTranslateContext.Provider value={{ language, setLanguage, config }}>
            {children}
        </AutoTranslateContext.Provider>
    );
};

export const useAutoTranslateContext = () => {
    const context = useContext(AutoTranslateContext);
    if (!context) {
        throw new Error('useAutoTranslateContext must be used within an AutoTranslateProvider');
    }
    return context;
};
