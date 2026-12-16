declare const __APP_VERSION__: string;
declare const __SPEECH_WORKER_URL__: string;
declare const __SPLIT_MODEL_RESOURCES__: Record<string, import('./domain').SplitModelResource>;
declare var ChunkedModelResourceStore: new (cache: string, legacyCache: string, chunkBytes?: number, descriptors?: Record<string, import('./domain').SplitModelResource>) => import('./domain').ModelResourceStore;
