const express = require('express');
const cors = require('cors');
const multer = require('multer');
const xlsx = require('xlsx');
const fs = require('fs');
const path = require('path');
const { Anthropic } = require('@anthropic-ai/sdk');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const config = require('./config');

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadSize } });
const PORT = config.port;

app.use(cors({ origin: config.corsOrigin }));
app.use(express.json({ limit: config.maxJsonSize }));

const anthropic = new Anthropic({ apiKey: config.CLAUDE.CLAUDE_API_KEY });

const s3 = new S3Client({
  region: config.S3.region,
  credentials: {
    accessKeyId: config.S3.accessKeyId,
    secretAccessKey: config.S3.secretAccessKey,
  },
});

function loadTemplateSections(type) {
  function getAllSectionFiles(dir ) {
    let results = [];

    const list = fs.readdirSync(dir);

    list.forEach((file) => {
      const fullPath = path.join(dir, file);
      const stat = fs.statSync(fullPath);

      if (stat && stat.isDirectory()) {
        results = results.concat(getAllSectionFiles(fullPath, type));
      } else if (file.endsWith('Section.json')) {
        results.push(fullPath);
      }
    });

    return results;
  }

  const files = getAllSectionFiles(type === 'export' ? config.exportTemplateDir : config.importTemplateDir);

  return files.map((filePath) => {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);

    const fileName = path.basename(filePath);

    const title = fileName
      .replace(/Section\.json$/i, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/^./, (match) => match.toUpperCase());

    // New array format: [{key, value, subSection, primaryLevel}]
    if (Array.isArray(parsed)) {
      const fields = {};
      const subSections = {};
      const primaryLevels = {};
      parsed.forEach(({ key, value, subSection, primaryLevel }) => {
        fields[key] = value;
        subSections[key] = subSection || '';
        if (primaryLevel) primaryLevels[key] = primaryLevel;
      });
      return { title, fields, subSections, primaryLevels };
    }

    // Legacy object format: {key: label}
    return { title, fields: parsed, subSections: {} };
  });
}
function parseWorkbook(buffer, filename) {
  const isCsv = filename.toLowerCase().endsWith('.csv');
  const workbook = xlsx.read(buffer, { type: 'buffer', raw: false, cellDates: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, blankrows: false });
  if (!rows || rows.length === 0) return { headers: [], rows: [] };
  const headers = rows[0].map((header) => String(header || '').trim());
  const dataRows = rows.slice(1).map((row) => {
    const obj = {};
    headers.forEach((header, index) => {
      obj[header] = row[index] != null ? row[index] : '';
    });
    return obj;
  });
  return { headers, rows: dataRows };
}

function extractJsonObject(raw) {
  const start = raw.indexOf('{');
  if (start === -1) throw new Error('No JSON object found in AI response.');

  let depth = 0;
  let inString = false;
  let escape = false;

  for (let i = start; i < raw.length; i += 1) {
    const char = raw[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (char === '\\') {
        escape = true;
      } else if (char === '"') {
        inString = false;
      }
    } else {
      if (char === '"') {
        inString = true;
      } else if (char === '{') {
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          return raw.slice(start, i + 1);
        }
      }
    }
  }

  if (depth > 0) {
    // If the AI response was truncated, attempt to close open braces.
    return raw.slice(start) + '}'.repeat(depth);
  }

  throw new Error('Could not extract a complete JSON object from AI response.');
}

function sanitizeJson(raw) {
  let sanitized = raw.replace(/```json|```/g, '').trim();

  // Try to fix unquoted object keys like {invoiceNo: "..."}
  sanitized = sanitized.replace(/([{,]\s*)([A-Za-z0-9_]+)\s*:/g, '$1"$2":');

  // Convert single-quoted strings to double-quoted strings.
  sanitized = sanitized.replace(/'([^']*)'/g, '"$1"');

  // Remove trailing commas before object/array endings.
  sanitized = sanitized.replace(/,\s*}/g, '}').replace(/,\s*]/g, ']');

  return sanitized;
}

function parseAiJson(raw) {
  const cleaned = sanitizeJson(raw.trim());
  try {
    return JSON.parse(cleaned);
  } catch (firstError) {
    try {
      const extracted = extractJsonObject(cleaned);
      try {
        return JSON.parse(extracted);
      } catch (secondError) {
        const sanitized = sanitizeJson(extracted);
        return JSON.parse(sanitized);
      }
    } catch (extractError) {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start !== -1 && end > start) {
        const fallback = cleaned.slice(start, end + 1);
        return JSON.parse(sanitizeJson(fallback));
      }
      throw new Error(`Could not parse AI JSON response: ${firstError.message}`);
    }
  }
}

function flattenContentBlock(block) {
  if (block == null) return '';
  if (typeof block === 'string') return block;
  if (Array.isArray(block)) return block.map(flattenContentBlock).join('');
  if (typeof block === 'object') {
    if (typeof block.text === 'string') return block.text;
    if (Array.isArray(block.content)) return block.content.map(flattenContentBlock).join('');
  }
  return '';
}

function extractMessageText(message) {
  if (!message || !Array.isArray(message.content)) return '';
  return message.content.map(flattenContentBlock).join('').trim();
}

app.post('/api/parse', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'File is required.' });
  }
  try {
    const { headers, rows } = parseWorkbook(req.file.buffer, req.file.originalname);
    const templateSections = loadTemplateSections(req?.query?.type);
    return res.json({ headers, rows, preview: rows.slice(0, 10), templateSections });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Failed to parse file.' });
  }
});

app.post('/api/ai-map', async (req, res) => {
  const { headers, templateSections } = req.body;
  if (!Array.isArray(headers) || !Array.isArray(templateSections)) {
    return res.status(400).json({ error: 'Headers and templateSections are required.' });
  }

  // Build a condensed field list: [{key, label}] — labels aid semantic matching but we skip verbose nulls in the response
  const allFields = templateSections.reduce((acc, section) => ({ ...acc, ...section.fields }), {});
  const fieldList = Object.entries(allFields).map(([key, label]) => ({ key, label }));

  const prompt = `Map each source header to the best matching template field key based on semantic similarity.

Source headers (${headers.length}):
${JSON.stringify(headers)}

Template fields (key → label):
${fieldList.map(({ key, label }) => `${key}: ${label}`).join('\n')}

Rules:
- Return a compact JSON object: { "templateKey": "sourceHeader" }
- Only include keys that have a confident match — omit keys with no match
- Use each source header at most once
- No markdown, no code fences, no extra text`;

  try {
    const response = await anthropic.messages.create({
      model: config.CLAUDE.CLAUDE_MODEL || 'claude-3-5-sonnet-20241022',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 8096,
      temperature: 0,
    });

    const text = extractMessageText(response);
    const parsed = parseAiJson(text);

    // Build full mapping: matched keys get their header, everything else gets null
    const usedHeaders = new Set();
    const uniqueMapping = {};

    // First pass: collect valid AI matches
    const aiMatches = typeof parsed === 'object' && parsed !== null ? parsed : {};
    Object.entries(aiMatches).forEach(([field, header]) => {
      if (typeof header === 'string' && headers.includes(header) && !usedHeaders.has(header)) {
        usedHeaders.add(header);
        uniqueMapping[field] = header;
      }
    });

    // Second pass: fill remaining template keys with null
    Object.keys(allFields).forEach((field) => {
      if (!(field in uniqueMapping)) {
        uniqueMapping[field] = null;
      }
    });

    return res.json({ mapping: uniqueMapping });
  } catch (error) {
    console.error('AI mapping error:', error);
    return res.status(500).json({ error: 'AI mapping failed.' });
  }
});

app.post('/api/map', (req, res) => {
  const { mapping, rows } = req.body;
  if (!mapping || !rows) {
    return res.status(400).json({ error: 'Mapping and rows are required.' });
  }
  const templateSections = loadTemplateSections();
  const mapped = rows.map((row) => {
    const item = {};
    templateSections.forEach((section) => {
      const sectionKey = section.title.toLowerCase().replace(/\s+/g, '');
      item[sectionKey] = {};
      Object.keys(section.fields).forEach((fieldKey) => {
        const sourceKey = mapping[fieldKey];
        item[sectionKey][fieldKey] = sourceKey ? row[sourceKey] ?? '' : '';
      });
    });
    return item;
  });
  return res.json({ mapped, templateSections });
});

app.post('/api/export', (req, res) => {
  const { mappedData } = req.body;
  if (!Array.isArray(mappedData)) {
    return res.status(400).json({ error: 'Mapped data is required.' });
  }
  try {
    const worksheet = xlsx.utils.json_to_sheet(mappedData);
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, 'MappedData');
    const buffer = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Disposition', 'attachment; filename="mapped-data.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(buffer);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Failed to export Excel.' });
  }
});

app.post('/api/save-s3', async (req, res) => {
  const { mappedData, fileName } = req.body;
  if (!mappedData || typeof mappedData !== 'object') {
    return res.status(400).json({ error: 'mappedData is required.' });
  }
  if (!config.S3.bucket) {
    return res.status(500).json({ error: 'S3 bucket is not configured on the server.' });
  }

  const key = `${config.S3.keyPrefix}${fileName || `job-${Date.now()}.json`}`;

  try {
    await s3.send(new PutObjectCommand({
      Bucket: config.S3.bucket,
      Key: key,
      Body: JSON.stringify(mappedData, null, 2),
      ContentType: 'application/json',
    }));

    return res.json({ success: true, key });
  } catch (error) {
    console.error('S3 save error:', error);
    return res.status(500).json({ error: 'Failed to save to S3.' });
  }
});

app.listen(PORT, () => {
  console.log(`Backend listening on http://localhost:${PORT}`);
});
