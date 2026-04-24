# Document Parsing Monorepo

This repo contains a frontend React app and a backend Express API for mapping Excel/CSV headers to a JSON template and exporting mapped data back to Excel.

## Structure

- `backend/`: Express server with file upload and mapping endpoints.
- `frontend/`: React + Vite client for upload, mapping, preview, JSON generation, and Excel export.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Run the backend:
   ```bash
   npm run start:backend
   ```
3. Run the frontend:
   ```bash
   npm run start:frontend
   ```

## Workflow

1. Choose `Import` or `Export`.
2. Upload an Excel or CSV file.
3. Map source headers to the template JSON keys.
4. Preview mapped JSON.
5. Download mapped output as Excel.
