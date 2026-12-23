export const DEFAULT_EXCLUDED_DIRS = [
  'node_modules',
  '.git',
  '.venv',
  '__pycache__',
  '.idea',
  '.vscode',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor'
];

export const DEFAULT_CODE_EXTENSIONS = [
  '.py',
  '.ipynb',
  '.js',
  '.ts',
  '.jsx',
  '.tsx',
  '.r',
  '.rmd',
  '.java',
  '.scala',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts'
];

export const DEFAULT_AI_LIBRARIES = [
  // LLM and generative AI SDKs (the integrations AI disclosure rules care about most)
  'openai',
  '@openai',
  'anthropic',
  '@anthropic-ai',
  'langchain',
  '@langchain',
  'llama_index',
  'llamaindex',
  'google.generativeai',
  'google.genai',
  '@google/generative-ai',
  '@google/genai',
  'vertexai',
  'cohere',
  'cohere-ai',
  'mistralai',
  '@mistralai',
  'groq',
  'groq-sdk',
  'replicate',
  'ollama',
  'litellm',
  '@ai-sdk',
  // The Vercel AI SDK core package: import { streamText } from "ai"
  'ai',
  '@azure/openai',
  'azure.ai.inference',
  // Python ML/AI libraries
  'sklearn',
  'scikit-learn',
  'tensorflow',
  'torch',
  'pytorch',
  'keras',
  'xgboost',
  'lightgbm',
  'catboost',
  'transformers',
  'huggingface',
  'spacy',
  'nltk',
  'gensim',
  'fastai',
  'opencv',
  'cv2',
  // JavaScript ML/AI libraries
  '@tensorflow',
  'ml5',
  'brain.js',
  'synaptic',
  '@huggingface',
  // R packages
  'caret',
  'randomForest',
  'kernlab',
  'nnet',
  'rpart'
];

export const DEFAULT_AI_FUNCTIONS = [
  // Training/fitting
  'fit',
  'train',
  'fit_transform',
  'compile',
  // Prediction/inference
  'predict',
  'transform',
  'inference',
  'forward',
  // Evaluation
  'score',
  'evaluate',
  'accuracy_score',
  'classification_report',
  // Data preparation
  'preprocessing',
  'tokenize',
  'encode',
  'normalize',
  // Fine-tuning / generative
  'generate',
  'fine_tune',
  'finetune'
];

/**
 * Calls that only an AI SDK makes. A file with one of these is an AI file even when the client
 * comes from elsewhere (a wrapper module, a dependency-injected client).
 */
export const DEFAULT_MODEL_CALLS = [
  'chat.completions.create',
  'responses.create',
  'completions.create',
  'embeddings.create',
  'messages.create',
  'messages.stream',
  'generateText',
  'streamText',
  'generateObject',
  'streamObject',
  'generate_content',
  'generateContent',
  'ChatCompletion.create'
];

/**
 * AI provider API hosts. A call to one of these with plain fetch(), axios, requests or curl is an
 * AI call, even with no SDK installed. `pattern` is a regular expression source matched against
 * code with its comments removed; `name` is the provider the review shows (a name, not a host,
 * so this list is not itself a call to every provider).
 *
 * Wildcard hosts start at the part after the wildcard ("…openai.azure.com"), so a host built
 * with a template (`https://${resource}.openai.azure.com`) or "+" still matches.
 *
 * A host ends where its name ends: "api.openai.com.example.org" is somebody else's.
 */
export const DEFAULT_AI_ENDPOINTS = [
  { name: 'OpenAI API', pattern: String.raw`(?<![\w.-])api\.openai\.com(?!\.?[\w-])` },
  { name: 'Anthropic API', pattern: String.raw`(?<![\w.-])api\.anthropic\.com(?!\.?[\w-])` },
  { name: 'Azure OpenAI', pattern: String.raw`\.openai\.azure\.com(?!\.?[\w-])` },
  { name: 'Azure OpenAI', pattern: String.raw`\.cognitiveservices\.azure\.com\/openai\b` },
  { name: 'Azure AI Foundry', pattern: String.raw`\.(?:services|models)\.ai\.azure\.com(?!\.?[\w-])` },
  { name: 'Google Gemini API', pattern: String.raw`(?<![\w.-])generativelanguage\.googleapis\.com(?!\.?[\w-])` },
  { name: 'Google Vertex AI', pattern: String.raw`(?<![\w.])(?:[\w-]*-)?aiplatform\.googleapis\.com(?!\.?[\w-])` },
  { name: 'Mistral API', pattern: String.raw`(?<![\w.-])api\.mistral\.ai(?!\.?[\w-])` },
  { name: 'Cohere API', pattern: String.raw`(?<![\w.-])api\.cohere\.(?:ai|com)(?!\.?[\w-])` },
  { name: 'Groq API', pattern: String.raw`(?<![\w.-])api\.groq\.com(?!\.?[\w-])` },
  { name: 'Together AI', pattern: String.raw`(?<![\w.-])api\.together\.(?:xyz|ai)(?!\.?[\w-])` },
  { name: 'DeepSeek API', pattern: String.raw`(?<![\w.-])api\.deepseek\.com(?!\.?[\w-])` },
  { name: 'OpenRouter', pattern: String.raw`(?<![\w.-])openrouter\.ai\/api\b` },
  { name: 'Hugging Face Inference', pattern: String.raw`(?<![\w.-])(?:api-inference|router)\.huggingface\.co(?!\.?[\w-])` },
  { name: 'Amazon Bedrock', pattern: String.raw`(?<![\w.-])bedrock-(?:agent-)?runtime\.[\w$\{\}.-]*amazonaws\.com(?:\.cn)?(?!\.?[\w-])` },
  // boto3.client("bedrock-runtime") and new BedrockRuntimeClient pick the host from the service name.
  { name: 'Amazon Bedrock', pattern: String.raw`['"](?:@aws-sdk\/client-)?bedrock-(?:agent-)?runtime['"]` },
  { name: 'Amazon Bedrock', pattern: String.raw`\bBedrock(?:Agent)?Runtime(?:Async)?Client\b` },
  { name: 'Perplexity API', pattern: String.raw`(?<![\w.-])api\.perplexity\.ai(?!\.?[\w-])` },
  { name: 'xAI API', pattern: String.raw`(?<![\w.-])api\.x\.ai(?!\.?[\w-])` },
  { name: 'Replicate API', pattern: String.raw`(?<![\w.-])api\.replicate\.com(?!\.?[\w-])` },
  { name: 'Fireworks AI', pattern: String.raw`(?<![\w.-])api\.fireworks\.ai(?!\.?[\w-])` }
];

/**
 * Environment variables that hold an AI provider's base URL: `fetch(`${process.env.OPENAI_BASE_URL}/chat/completions`)`.
 * Matched only where the code reads the environment (process.env, import.meta.env, os.environ,
 * os.getenv, Sys.getenv, System.getenv), never as a bare word. Prefixes such as NEXT_PUBLIC_ count.
 */
export const DEFAULT_AI_BASE_URL_ENV = String.raw`(?:[A-Z][A-Z0-9]*_)*?(?:OPENAI|AZURE_OPENAI|ANTHROPIC|CLAUDE|GEMINI|GOOGLE_GENAI|GOOGLE_AI|VERTEX_AI|MISTRAL|COHERE|GROQ|TOGETHER|TOGETHER_AI|DEEPSEEK|OPENROUTER|HUGGINGFACE|HF_INFERENCE|PERPLEXITY|XAI|GROK|BEDROCK|OLLAMA|LITELLM|LLM)_(?:API_)?(?:BASE_URL|BASE|ENDPOINT|URL|HOST)`;
