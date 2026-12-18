export const builtins = ['openai', 'claude', 'gemini'] as const;
export const customIds = ['custom1','custom2','custom3','custom4','custom5'] as const;
export const providers = [...builtins,...customIds] as const;
export const isCustom = (id:AiProvider): id is typeof customIds[number] => customIds.some(slot=>slot===id);
export type AiProvider = typeof providers[number];

// A provider can namespace models, but a model must never specify a URL or a relative path.
export const modelCode = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*(\/[a-zA-Z0-9][a-zA-Z0-9_.:-]*)*$/;
export const textModelCode = /^(?!gpt-image-)[a-zA-Z0-9][a-zA-Z0-9_.:-]*(\/[a-zA-Z0-9][a-zA-Z0-9_.:-]*)*$/;
