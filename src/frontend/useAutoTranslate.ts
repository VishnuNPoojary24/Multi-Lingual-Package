import { useEffect, useRef } from 'react';
import { useAutoTranslateContext } from './AutoTranslateContext';

// Configuration for ignored tags
const IGNORED_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'TEXTAREA', 'NOSCRIPT']);
const TRANSLATABLE_ATTRS = [
    'placeholder', 'title', 'aria-label', 'label', 'labelText', 'helperText',
    'alt', 'aria-description', 'description', 'data-label', 'data-title',
    'data-placeholder', 'status-icon-description', 'legendText', 'invalidText', 'warnText'
];

const originalTexts = new WeakMap<Node, string>();
const originalAttrs = new WeakMap<Element, Map<string, string>>();
const lastAppliedTexts = new WeakMap<Node, string>();
const lastAppliedAttrs = new WeakMap<Element, Map<string, string>>();
const pendingNodes = new WeakSet<Node>();
const pendingAttrs = new WeakMap<Element, Set<string>>();
const retryNodes = new WeakMap<Node, number>();
const retryAttrs = new WeakMap<Element, Map<string, number>>();

const MAX_RETRIES = 2;
const BATCH_DEBOUNCE_MS = 60;
const RETRY_DELAY_MS = 300;
const MAX_BATCH_ITEMS = 60;

const hasLetters = (text: string) => /[A-Za-z\u00C0-\u024F]/.test(text);
const isClockLikeValue = (text: string) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(text.trim());
const NO_TRANSLATE_SELECTOR = '[data-no-translate="true"]';

const isTranslatableText = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    if (isClockLikeValue(trimmed)) return false;
    if (!hasLetters(trimmed)) return false;
    return true;
};

const isInsideNoTranslate = (node: Node | null) => {
    if (!node) return false;
    let current: Node | null = node instanceof Element ? node : node.parentNode;
    while (current) {
        if (current instanceof Element && current.matches(NO_TRANSLATE_SELECTOR)) return true;
        if (current.parentNode) {
            current = current.parentNode;
            continue;
        }
        if (current instanceof ShadowRoot) {
            current = current.host;
            continue;
        }
        current = null;
    }
    return false;
};

export const useAutoTranslate = () => {
    const { language: targetLang, config } = useAutoTranslateContext();
    const { apiEndpoint, tenant } = config;

    const observersRef = useRef<MutationObserver[]>([]);
    const observedRootsRef = useRef<WeakSet<Node>>(new WeakSet<Node>());
    type QueueItem = { node: Text } | { element: Element; attr: string };
    const batchQueueRef = useRef<QueueItem[]>([]);
    const batchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isProcessingBatchRef = useRef(false);
    const translationCacheRef = useRef<Map<string, Map<string, string>>>(new Map());

    useEffect(() => {
        observedRootsRef.current = new WeakSet<Node>();
        observersRef.current.forEach(obs => obs.disconnect());
        observersRef.current = [];
        if (batchTimeoutRef.current) clearTimeout(batchTimeoutRef.current);
        isProcessingBatchRef.current = false;
        batchQueueRef.current = [];

        const applyText = (node: Text, translatedText: string) => {
            if (node.textContent !== translatedText) {
                node.textContent = translatedText;
                lastAppliedTexts.set(node, translatedText);
                if (node.parentElement) node.parentElement.setAttribute('data-translated', 'true');
            }
        };

        const applyAttr = (element: Element, attr: string, translatedText: string) => {
            if (element.getAttribute(attr) !== translatedText) {
                element.setAttribute(attr, translatedText);
                let attrMap = lastAppliedAttrs.get(element);
                if (!attrMap) {
                    attrMap = new Map<string, string>();
                    lastAppliedAttrs.set(element, attrMap);
                }
                attrMap.set(attr, translatedText);
                element.setAttribute('data-attrs-translated', 'true');
            }
        };

        if (!targetLang || targetLang === 'en') {
            const revert = (node: Node | ShadowRoot) => {
                if (node.nodeType === Node.TEXT_NODE) {
                    const original = originalTexts.get(node);
                    if (original !== undefined && node.textContent !== original) {
                        node.textContent = original;
                        if ((node as Text).parentElement) (node as Text).parentElement!.removeAttribute('data-translated');
                    }
                } else if (node.nodeType === Node.ELEMENT_NODE) {
                    const element = node as Element;
                    const originals = originalAttrs.get(element);
                    if (originals) {
                        originals.forEach((val, attr) => {
                            if (element.getAttribute(attr) !== val) element.setAttribute(attr, val);
                        });
                        element.removeAttribute('data-attrs-translated');
                    }
                }
                if (node instanceof Element && node.shadowRoot) revert(node.shadowRoot);
                node.childNodes.forEach(revert);
            };
            if (targetLang === 'en') revert(document.body);
            return;
        }

        const scheduleBatch = (delay = BATCH_DEBOUNCE_MS) => {
            if (batchTimeoutRef.current) return;
            batchTimeoutRef.current = setTimeout(() => {
                batchTimeoutRef.current = null;
                void processBatch();
            }, delay);
        };

        const getSourceText = (item: QueueItem): string => {
            if ('node' in item) return originalTexts.get(item.node) || item.node.textContent || '';
            const originals = originalAttrs.get(item.element);
            return originals?.get(item.attr) || item.element.getAttribute(item.attr) || '';
        };

        const processBatch = async () => {
            if (isProcessingBatchRef.current) return;
            isProcessingBatchRef.current = true;
            try {
                while (batchQueueRef.current.length > 0) {
                    const currentBatch = batchQueueRef.current.splice(0, MAX_BATCH_ITEMS);
                    let shouldRetryBatch = false;
                    const sourceTexts = currentBatch.map(getSourceText);
                    const cacheByLang = (() => {
                        let cache = translationCacheRef.current.get(targetLang);
                        if (!cache) {
                            cache = new Map<string, string>();
                            translationCacheRef.current.set(targetLang, cache);
                        }
                        return cache;
                    })();

                    const uniqueSourceTexts: string[] = [];
                    const sourceToBatchIndexes = new Map<string, number[]>();
                    sourceTexts.forEach((sourceText, index) => {
                        const indexes = sourceToBatchIndexes.get(sourceText);
                        if (indexes) {
                            indexes.push(index);
                        } else {
                            sourceToBatchIndexes.set(sourceText, [index]);
                            uniqueSourceTexts.push(sourceText);
                        }
                    });

                    const uncachedSources: string[] = [];
                    uniqueSourceTexts.forEach((sourceText) => {
                        const cached = cacheByLang.get(sourceText);
                        if (cached !== undefined) {
                            const indexes = sourceToBatchIndexes.get(sourceText) || [];
                            indexes.forEach((batchIndex) => {
                                const item = currentBatch[batchIndex];
                                if ('node' in item) {
                                    applyText(item.node, cached);
                                } else {
                                    applyAttr(item.element, item.attr, cached);
                                }
                            });
                        } else {
                            uncachedSources.push(sourceText);
                        }
                    });

                    try {
                        if (uncachedSources.length > 0) {
                            const response = await fetch(apiEndpoint, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', 'x-tenant': tenant },
                                body: JSON.stringify({ texts: uncachedSources, targetLang, sourceLang: 'en' }),
                            });

                            if (response.ok) {
                                const data = await response.json();
                                const degraded = data?.degraded === true;
                                if (degraded) shouldRetryBatch = true;
                                const translatedTexts = Array.isArray(data.translatedTexts) ? data.translatedTexts : [];
                                uncachedSources.forEach((sourceText, index) => {
                                    const translatedText = translatedTexts[index] ?? sourceText;
                                    if (!degraded) cacheByLang.set(sourceText, translatedText);
                                    const batchIndexes = sourceToBatchIndexes.get(sourceText) || [];
                                    batchIndexes.forEach((batchIndex) => {
                                        const item = currentBatch[batchIndex];
                                        if ('node' in item) applyText(item.node, translatedText);
                                        else applyAttr(item.element, item.attr, translatedText);
                                    });
                                });
                            } else {
                                shouldRetryBatch = true;
                            }
                        }
                    } catch (error) {
                        shouldRetryBatch = true;
                        console.error('[useAutoTranslate] Batch failed', error);
                    } finally {
                        currentBatch.forEach(item => {
                            if ('node' in item) {
                                if (!shouldRetryBatch) retryNodes.delete(item.node);
                                pendingNodes.delete(item.node);
                            } else {
                                if (!shouldRetryBatch) {
                                    const attrRetries = retryAttrs.get(item.element);
                                    if (attrRetries) {
                                        attrRetries.delete(item.attr);
                                        if (attrRetries.size === 0) retryAttrs.delete(item.element);
                                    }
                                }
                                const attrSet = pendingAttrs.get(item.element);
                                if (!attrSet) return;
                                attrSet.delete(item.attr);
                                if (attrSet.size === 0) pendingAttrs.delete(item.element);
                            }
                        });

                        if (shouldRetryBatch) {
                            const retryableItems: QueueItem[] = [];
                            currentBatch.forEach((item) => {
                                if ('node' in item) {
                                    const retries = retryNodes.get(item.node) || 0;
                                    if (retries < MAX_RETRIES) {
                                        retryNodes.set(item.node, retries + 1);
                                        retryableItems.push(item);
                                    }
                                } else {
                                    let attrRetries = retryAttrs.get(item.element);
                                    if (!attrRetries) {
                                        attrRetries = new Map<string, number>();
                                        retryAttrs.set(item.element, attrRetries);
                                    }
                                    const retries = attrRetries.get(item.attr) || 0;
                                    if (retries < MAX_RETRIES) {
                                        attrRetries.set(item.attr, retries + 1);
                                        retryableItems.push(item);
                                    }
                                }
                            });

                            if (retryableItems.length > 0) {
                                batchQueueRef.current.push(...retryableItems);
                                scheduleBatch(RETRY_DELAY_MS);
                            }
                        }
                    }
                }
            } finally {
                isProcessingBatchRef.current = false;
                if (batchQueueRef.current.length > 0) scheduleBatch(0);
            }
        };

        const queueItem = (item: QueueItem, refreshSource = false) => {
            if ('node' in item) { if (isInsideNoTranslate(item.node)) return; }
            else { if (isInsideNoTranslate(item.element)) return; }

            const currentText = 'node' in item ? item.node.textContent || '' : item.element.getAttribute(item.attr) || '';

            if ('node' in item) {
                if (pendingNodes.has(item.node)) return;
                if (refreshSource || !originalTexts.has(item.node)) originalTexts.set(item.node, currentText);
                const sourceText = originalTexts.get(item.node) || currentText;
                if (!isTranslatableText(sourceText)) return;
                const cached = translationCacheRef.current.get(targetLang)?.get(sourceText);
                if (cached !== undefined) {
                    applyText(item.node, cached);
                    return;
                }
                pendingNodes.add(item.node);
            } else {
                let attrSet = pendingAttrs.get(item.element);
                if (!attrSet) {
                    attrSet = new Set<string>();
                    pendingAttrs.set(item.element, attrSet);
                }
                if (attrSet.has(item.attr)) return;
                attrSet.add(item.attr);

                if (!originalAttrs.has(item.element)) originalAttrs.set(item.element, new Map());
                const originals = originalAttrs.get(item.element)!;
                if (refreshSource || !originals.has(item.attr)) originals.set(item.attr, currentText);
                const sourceText = originals.get(item.attr) || currentText;
                if (!isTranslatableText(sourceText)) {
                    attrSet.delete(item.attr);
                    if (attrSet.size === 0) pendingAttrs.delete(item.element);
                    return;
                }
                const cached = translationCacheRef.current.get(targetLang)?.get(sourceText);
                if (cached !== undefined) {
                    applyAttr(item.element, item.attr, cached);
                    attrSet.delete(item.attr);
                    if (attrSet.size === 0) pendingAttrs.delete(item.element);
                    return;
                }
            }
            batchQueueRef.current.push(item);
            if (batchQueueRef.current.length >= MAX_BATCH_ITEMS) {
                if (batchTimeoutRef.current) {
                    clearTimeout(batchTimeoutRef.current);
                    batchTimeoutRef.current = null;
                }
                void processBatch();
                return;
            }
            scheduleBatch();
        };

        const traverseAndQueue = (node: Node | ShadowRoot) => {
            if (node.nodeType === Node.ELEMENT_NODE) {
                const element = node as Element;
                if (IGNORED_TAGS.has(element.tagName)) return;
                if (isInsideNoTranslate(element)) return;
                TRANSLATABLE_ATTRS.forEach(attr => {
                    if (element.hasAttribute(attr)) queueItem({ element, attr });
                });
                if (element.shadowRoot) { setupObserver(element.shadowRoot); traverseAndQueue(element.shadowRoot); }
            } else if (node.nodeType === Node.TEXT_NODE) {
                const parent = node.parentNode;
                if (parent && parent instanceof Element && IGNORED_TAGS.has(parent.tagName)) return;
                queueItem({ node: node as Text });
            }
            node.childNodes.forEach(traverseAndQueue);
        };

        const handleMutations = (mutations: MutationRecord[]) => {
            mutations.forEach((mutation) => {
                if (mutation.type === 'childList') mutation.addedNodes.forEach(traverseAndQueue);
                else if (mutation.type === 'characterData') {
                    const node = mutation.target as Text;
                    if (lastAppliedTexts.get(node) === node.textContent) return;
                    queueItem({ node }, true);
                } else if (mutation.type === 'attributes') {
                    const el = mutation.target as Element;
                    const attr = mutation.attributeName;
                    if (!attr || !TRANSLATABLE_ATTRS.includes(attr)) return;
                    const lastAttrs = lastAppliedAttrs.get(el);
                    if (lastAttrs && lastAttrs.get(attr) === el.getAttribute(attr)) return;
                    queueItem({ element: el, attr }, true);
                }
            });
        };

        const setupObserver = (root: Node | ShadowRoot) => {
            if (observedRootsRef.current.has(root)) return;
            observedRootsRef.current.add(root);
            const observer = new MutationObserver(handleMutations);
            observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: TRANSLATABLE_ATTRS });
            observersRef.current.push(observer);
        };

        const discoverShadows = (root: Node | ShadowRoot) => {
            if (root instanceof Element && root.shadowRoot) {
                if (!observedRootsRef.current.has(root.shadowRoot)) {
                    setupObserver(root.shadowRoot);
                    traverseAndQueue(root.shadowRoot);
                }
                root.shadowRoot.childNodes.forEach(discoverShadows);
            }
            root.childNodes.forEach(discoverShadows);
        };

        setupObserver(document.body);
        traverseAndQueue(document.body);
        const shadowDiscoveryInterval = setInterval(() => discoverShadows(document.body), 1000);
        return () => {
            if (batchTimeoutRef.current) clearTimeout(batchTimeoutRef.current);
            clearInterval(shadowDiscoveryInterval);
            observersRef.current.forEach(obs => obs.disconnect());
            observersRef.current = [];
        };
    }, [targetLang, apiEndpoint, tenant]);
};
