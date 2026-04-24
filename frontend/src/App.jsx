import { useState } from 'react';
import axios from 'axios';
import { API_URL } from './config';

const backendUrl = API_URL;

function App() {
  const [jobType, setJobType] = useState('import');
  const [file, setFile] = useState(null);
  const [headers, setHeaders] = useState([]);
  const [preview, setPreview] = useState([]);
  const [templateSections, setTemplateSections] = useState([]);
  const [template, setTemplate] = useState({});
  const [mapping, setMapping] = useState({});
  const [status, setStatus] = useState('');
  const [showMappedPopup, setShowMappedPopup] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState({});
  const [collapsedSubSections, setCollapsedSubSections] = useState({});

  const toggleSection = (title) => {
    setCollapsedSections((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  const toggleSubSection = (sectionTitle, subSectionName) => {
    const key = `${sectionTitle}::${subSectionName}`;
    setCollapsedSubSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleFileChange = (event) => {
    setFile(event.target.files[0]);
  };
  // ADD THIS FUNCTION inside App() before return

  const handleDownloadJson = () => {
    if (!Object.values(mapping).some(Boolean)) return;

    const mappedOnly = Object.entries(mapping).reduce((acc, [key, value]) => {
      if (value) acc[key] = value;
      return acc;
    }, {});

    const blob = new Blob(
      [JSON.stringify(mappedOnly, null, 2)],
      { type: "application/json" }
    );

    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");

    const baseName = file
      ? file.name.replace(/\.[^/.]+$/, "")
      : "mapped-data";

    link.href = url;
    link.download = `${baseName}.json`;
    link.click();

    window.URL.revokeObjectURL(url);
  };
  const handleParse = async () => {
    if (!file) return;
    setStatus('Parsing file...');
    const formData = new FormData();
    formData.append('file', file);
    try {
      const response = await axios.post(`${backendUrl}/api/parse?type=${jobType}`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const parsedHeaders = (response.data.headers || []).map((header) => String(header || '').trim());
      const sections = response.data.templateSections || [];
      const combinedTemplate = sections.reduce((acc, section) => ({ ...acc, ...section.fields }), {});
      setHeaders(parsedHeaders);
      setPreview(response.data.preview || []);
      setTemplateSections(sections);
      setTemplate(combinedTemplate);
      setMapping(Object.keys(combinedTemplate).reduce((acc, key) => {
        acc[key] = '';
        return acc;
      }, {}));
      setCollapsedSections(sections.reduce((acc, s) => ({ ...acc, [s.title]: true }), {}));
      setStatus(parsedHeaders.length ? 'File uploaded. Map fields to the template.' : 'No headers found in the uploaded file.');
    } catch (error) {
      console.error(error);
      setStatus('Unable to parse the file.');
    }
  };

  const handleMappingChange = (templateKey, value) => {
    setMapping((prev) => ({ ...prev, [templateKey]: value }));
  };

  const handleDragStart = (sourceHeader) => (event) => {
    event.dataTransfer.setData('text/plain', sourceHeader);
    event.dataTransfer.effectAllowed = 'move';
  };

  const handleDrop = (templateKey) => (event) => {
    event.preventDefault();
    const sourceHeader = event.dataTransfer.getData('text/plain');
    if (sourceHeader) {
      handleMappingChange(templateKey, sourceHeader);
    }
  };

  const handleDragOver = (event) => {
    event.preventDefault();
  };

  const handleClearMapping = (templateKey) => {
    handleMappingChange(templateKey, '');
  };

  const duplicateKeyCounts = templateSections.reduce((counts, section) => {
    Object.keys(section.fields).forEach((fieldKey) => {
      counts[fieldKey] = (counts[fieldKey] || 0) + 1;
    });
    return counts;
  }, {});

  const handleMapWithAi = async () => {
    if (!headers.length || !templateSections.length) {
      setStatus('Upload file and load the template before using AI mapping.');
      return;
    }

    setAiLoading(true);
    setStatus('Mapping fields automatically with AI...');

    try {
      const response = await axios.post(`${backendUrl}/api/ai-map`, {
        headers,
        templateSections,
      });

      if (!response.data || typeof response.data.mapping !== 'object') {
        throw new Error('Invalid AI mapping response');
      }

      setMapping(response.data.mapping);
      setStatus('AI mapping complete. Review the mapped fields.');
    } catch (error) {
      console.error('AI mapping error:', error);
      setStatus('AI mapping failed. Please try again.');
    } finally {
      setAiLoading(false);
    }
  };
  const handleSaveJson = async () => {
    if (!Object.values(mapping).some(Boolean)) return;
    setStatus('Saving mapping to S3...');
    try {
      const baseName = file ? file.name.replace(/\.[^/.]+$/, '') : `mapping-${Date.now()}`;
      const fileName = `${baseName}.json`;
      const response = await axios.post(`${backendUrl}/api/save-s3`, {
        mappedData: mapping,
        fileName,
      });
      setStatus(`Mapping saved to S3: ${response.data.key}`);
    } catch (error) {
      console.error('S3 save error:', error);
      setStatus('Failed to save mapping to S3.');
    }
  };

  return (
    <div className="app-shell">
      <div className="card">
        <h1>Document Parser</h1>
        <p>Select a job type and upload a CSV/Excel file to map headers to your JSON template.</p>

        <div className="field-row">
          <label>Job Type</label>
          <select value={jobType} onChange={(e) => setJobType(e.target.value)}>
            <option value="import">Import</option>
            <option value="export">Export</option>
          </select>
        </div>

        <div className="field-row">
          <label>File</label>
          <input type="file" accept=".csv,.xlsx,.xls" onChange={handleFileChange} />
        </div>

        <button onClick={()=>{handleParse(jobType)}} disabled={!file}>Upload & Parse</button>

        {headers.length > 0 && (
          <section>
            <h2>Preview</h2>
            <div className="preview-table-wrapper">
              <table>
                <thead>
                  <tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr>
                </thead>
                <tbody>
                  {preview.map((row, index) => (
                    <tr key={index}>
                      {headers.map((header) => <td key={header}>{row[header]}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h2>Mapping</h2>
            <div className="mapping-toolbar">
              <button onClick={handleMapWithAi} disabled={!headers.length || !Object.keys(template).length}>Map With AI</button>
              
            </div>
            <p className="mapping-instructions">Drag a source column from the left into a template field on the right. You can also select from the dropdown.</p>
            <div className="dnd-container">
              <div className="source-card">
                <div className="source-card-header">Source columns</div>
                <div className="source-list">
                  {headers.length > 0 ? (
                    headers.map((header) => (
                      <button
                        key={header}
                        type="button"
                        className="draggable-item"
                        draggable
                        onDragStart={handleDragStart(header)}
                      >
                        {header || 'Untitled column'}
                      </button>
                    ))
                  ) : (
                    <div className="empty-state">Upload a file to populate source headers.</div>
                  )}
                </div>
              </div>

              <div className="template-card">
                <div
                  className="source-card-header"
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "14px"
                  }}
                >
                  <span>Template fields</span>

                  <button
                    type="button"
                    onClick={() => {
                      const cleared = Object.keys(mapping).reduce((acc, key) => {
                        acc[key] = "";
                        return acc;
                      }, {});
                      setMapping(cleared);
                    }}
                    disabled={!Object.values(mapping).some(Boolean)}
                    style={{
                      padding: "8px 14px",
                      fontSize: "13px",
                      background: "#ef4444"
                    }}
                  >
                    Clear All
                  </button>
                </div>
                <div className="target-list">
                  {[
                    { key: 'job', label: 'Job' },
                    { key: 'invoice', label: 'Invoice' },
                    { key: 'lineItem', label: 'Line Item' },
                  ].map(({ key: levelKey, label: levelLabel }) => {
                    const levelSections = {};
                    templateSections.forEach((section) => {
                      Object.entries(section.fields).forEach(([fieldKey, fieldLabel]) => {
                        const pl = section.primaryLevels && section.primaryLevels[fieldKey];
                        const matches = levelKey === 'lineItem'
                          ? (pl === 'lineItem' || pl === 'common table')
                          : pl === levelKey;
                        if (!matches) return;
                        if (!levelSections[section.title]) levelSections[section.title] = {};
                        const sub = (section.subSections && section.subSections[fieldKey]) || section.title;
                        if (!levelSections[section.title][sub]) levelSections[section.title][sub] = [];
                        levelSections[section.title][sub].push([fieldKey, fieldLabel]);
                      });
                    });

                    return (
                      <div key={levelKey} className="target-column">
                        <div className="level-column-header">{levelLabel}</div>
                        {Object.entries(levelSections).map(([sectionTitle, subSections]) => {
                          const isCollapsed = !!collapsedSections[sectionTitle];
                          return (
                            <div key={sectionTitle} className="template-section">
                              <h3 className="section-toggle" onClick={() => toggleSection(sectionTitle)}>
                                <span className={`section-chevron ${isCollapsed ? 'collapsed' : ''}`}>▾</span>
                                {sectionTitle}
                              </h3>
                              {!isCollapsed && Object.entries(subSections).map(([subSectionName, entries]) => {
                                const isSubCollapsed = !!collapsedSubSections[`${sectionTitle}::${subSectionName}`];
                                return (
                                  <div key={subSectionName} className="sub-section">
                                    <div className="sub-section-header" onClick={() => toggleSubSection(sectionTitle, subSectionName)}>
                                      <span className={`section-chevron ${isSubCollapsed ? 'collapsed' : ''}`}>▾</span>
                                      {subSectionName}
                                    </div>
                                    {!isSubCollapsed && (
                                      <div className="section-grid">
                                        {entries.map(([templateKey, templateLabel]) => (
                                          <div
                                            key={templateKey}
                                            className="drop-zone"
                                            onDrop={handleDrop(templateKey)}
                                            onDragOver={handleDragOver}
                                          >
                                            <div className="mapping-row">
                                              <div>
                                                <label className="template-label">
                                                  {templateLabel}
                                                  {duplicateKeyCounts[templateKey] > 1 && (
                                                    <span className="shared-badge">shared</span>
                                                  )}
                                                </label>
                                              </div>
                                              <div className="target-value">
                                                <span>{mapping[templateKey] || '—'}</span>
                                                {mapping[templateKey] && (
                                                  <button type="button" className="clear-button" onClick={() => handleClearMapping(templateKey)}>
                                                    Clear
                                                  </button>
                                                )}
                                              </div>
                                            </div>
                                            <select className="field-select" value={mapping[templateKey] || ''} onChange={(e) => handleMappingChange(templateKey, e.target.value)}>
                                              <option value="">-- select source header --</option>
                                              {headers.map((header) => (
                                                <option key={header} value={header}>{header}</option>
                                              ))}
                                            </select>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="review-card">
                <h3>Mapping Review</h3>
                <div className="review-box">
                  <strong>Mapped:</strong> {Object.values(mapping).filter(Boolean).length}
                </div>

                <div className="review-box">
                  <strong>Pending:</strong> {Object.keys(mapping).length - Object.values(mapping).filter(Boolean).length}
                </div>

                <button onClick={() => setShowMappedPopup(true)}>
                  Review Mapped
                </button>

                <button
                  style={{ marginTop: 10 }}
                  onClick={handleSaveJson}
                  disabled={!Object.values(mapping).some(Boolean)}
                >
                  Save
                </button>
                <button
                  onClick={handleDownloadJson}
                  disabled={!Object.values(mapping).some(Boolean)}
                >
                  Download Mapped JSON
                </button>
              </div>
            </div>

          </section>
        )}

        <p className="status">{status}</p>
      </div>

      {aiLoading && (
        <div className="ai-loading-overlay">
          <div className="ai-loading-box">
            <div className="ai-spinner" />
            <p>Mapping fields with AI…</p>
          </div>
        </div>
      )}

      {showMappedPopup && (
        <div className="popup-overlay" onClick={() => setShowMappedPopup(false)}>
          <div className="popup-box" onClick={(e) => e.stopPropagation()}>
            <div className="popup-header">
              <h3>Mapped Fields</h3>
              <button className="popup-close" onClick={() => setShowMappedPopup(false)}>×</button>
            </div>
            <div className="popup-body">
              {templateSections.map((section) => {
                // Group mapped entries by subSection
                const grouped = Object.entries(section.fields)
                  .filter(([key]) => mapping[key])
                  .reduce((acc, [key, label]) => {
                    const sub = (section.subSections && section.subSections[key]) || section.title;
                    if (!acc[sub]) acc[sub] = [];
                    acc[sub].push([key, label]);
                    return acc;
                  }, {});

                if (!Object.keys(grouped).length) return null;

                return (
                  <div key={section.title} className="popup-section">
                    <h4>{section.title}</h4>
                    {Object.entries(grouped).map(([subSectionName, entries]) => (
                      <div key={subSectionName} className="popup-subsection">
                        <div className="popup-subsection-header">{subSectionName}</div>
                        {entries.map(([key, label]) => (
                          <div key={key} className="popup-row">
                            <span className="popup-label">{label}</span>
                            <span className="popup-arrow">→</span>
                            <span className="popup-value">{mapping[key]}</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
