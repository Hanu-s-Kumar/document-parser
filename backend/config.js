const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '.env') });

const parseByteSize = (value) => {
    const normalized = String(value || '').trim().toLowerCase();
    const match = normalized.match(/^(\d+)(b|kb|mb|gb)?$/);
    if (!match) return 10 * 1024 * 1024;
    const [, amount, unit] = match;
    const size = Number(amount);
    switch (unit) {
        case 'gb': return size * 1024 * 1024 * 1024;
        case 'mb': return size * 1024 * 1024;
        case 'kb': return size * 1024;
        case 'b':
        default: return size;
    }
};

const env = process.env;
const importTemplateDir = env.TEMPLATE_DIR ? path.resolve(env.TEMPLATE_DIR) : path.join(__dirname, 'ImportTemplateJson');
const exportTemplateDir = env.TEMPLATE_DIR ? path.resolve(env.TEMPLATE_DIR) : path.join(__dirname, 'ExportTemplateJson');
const claudeConfig = {
    CLAUDE_MODEL: env.CLAUDE_MODEL || 'claude-3-5-sonnet-20241022',
    CLAUDE_API_KEY: env.CLAUDE_API_KEY,
};

const s3Config = {
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
    region: env.AWS_REGION || 'ap-south-1',
    bucket: env.S3_BUCKET,
    keyPrefix: env.S3_KEY_PREFIX || 'mapped-jobs/',
};

module.exports = {
    port: Number(env.PORT) || 4000,
    maxUploadSize: parseByteSize(env.MAX_UPLOAD_SIZE || '10mb'),
    maxJsonSize: env.MAX_JSON_SIZE || '10mb',
    corsOrigin: env.CORS_ORIGIN || '*',
    importTemplateDir,
    exportTemplateDir,
    env: env.NODE_ENV || 'development',
    CLAUDE: claudeConfig,
    S3: s3Config,
};
