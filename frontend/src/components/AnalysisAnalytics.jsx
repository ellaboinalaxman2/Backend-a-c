import { useState } from "react";

const severityColors = { critical: "#991b1b", high: "#dc2626", medium: "#d97706", low: "#16a34a" };

export function AnalysisAnalytics({ report }) {
  const counts = report.summary?.severity_counts || {};
  const maximum = Math.max(1, ...Object.values(counts));
  const extended = report.extended_analysis;
  return (
    <section className="panel-card">
      <h3>Visual analytics</h3>
      <div className="analytics-grid">
        <div>
          <h4>Findings by severity</h4>
          {Object.entries(severityColors).map(([name, color]) => (
            <div className="analytics-row" key={name}>
              <span>{name}</span>
              <div className="analytics-track"><div style={{ width: `${100 * (counts[name] || 0) / maximum}%`, background: color }} /></div>
              <strong>{counts[name] || 0}</strong>
            </div>
          ))}
        </div>
        <div>
          <h4>Languages by file count</h4>
          {(report.languages || []).map(language => (
            <div className="analytics-row" key={language.name}>
              <span>{language.name}</span>
              <div className="analytics-track"><div style={{ width: `${language.percentage}%`, background: "#16a34a" }} /></div>
              <strong>{language.files}</strong>
            </div>
          ))}
        </div>
      </div>
      {extended && <div className="analytics-grid analytics-notes">
        <div>
          <h4>Duplicate code</h4>
          <p>{extended.duplication.matching_blocks} matching blocks across {extended.duplication.sampled_blocks} sampled blocks.</p>
          <small>Exact normalized blocks of {extended.duplication.block_lines} lines.
            {extended.duplication.limit_reached && " Sampling limit reached."}</small>
          {extended.duplication.examples?.length > 0 && <details>
            <summary>Matching locations</summary>
            {extended.duplication.examples.map((x, i) => <p key={i}>{x.file}:{x.line} matches {x.matches_file}:{x.matches_line}</p>)}
          </details>}
        </div>
        <div>
          <h4>AI code signals</h4>
          <strong>{extended.ai_code_signals.assessment} · {extended.ai_code_signals.confidence} confidence</strong>
          <p>{extended.ai_code_signals.note}</p>
          {extended.ai_code_signals.examples?.map((x, i) => <small key={i}>{x.file}:{x.line} </small>)}
        </div>
      </div>}
    </section>
  );
}

export function ReportTable({ headers, rows, renderRow }) {
  const [page, setPage] = useState(0);
  const size = 100;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages - 1);
  return <>
    <div className="data-table-wrap"><table className="data-table">
      <thead><tr>{headers.map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.slice(current * size, (current + 1) * size).map((row, i) =>
        <tr key={current * size + i}>{renderRow(row).map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
    </table></div>
    {pages > 1 && <div className="report-pager">
      <button className="btn btn-outline btn-sm" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
      <span>Page {current + 1} of {pages}</span>
      <button className="btn btn-outline btn-sm" disabled={current === pages - 1} onClick={() => setPage(current + 1)}>Next</button>
    </div>}
  </>;
}
