import React, { useEffect, useState, useCallback } from 'react';
import { BookOpen, Download, FileText } from 'lucide-react';
import { apiFetch } from '../../lib/api';

export const IsoProgrammePage: React.FC = () => {
  const [programmes, setProgrammes] = useState<Array<Record<string, unknown>>>([]);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [exportPreview, setExportPreview] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<{ items: Array<Record<string, unknown>> }>('/api/iso/programmes')
      .then((res) => {
        setProgrammes(res.items);
        if (res.items[0]) {
          return apiFetch<Record<string, unknown>>(`/api/iso/programmes/${res.items[0].id}`).then(setDetail);
        }
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const exportSoA = async (standard: string) => {
    if (!detail) return;
    const data = await apiFetch(`/api/iso/programmes/${detail.id}/export-soa?standard=${encodeURIComponent(standard)}`);
    setExportPreview(JSON.stringify(data, null, 2));
  };

  const exportPack = async () => {
    if (!detail) return;
    const data = await apiFetch(`/api/iso/programmes/${detail.id}/export-auditor-pack`);
    setExportPreview(JSON.stringify(data, null, 2));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold m-0 flex items-center gap-2">
            <BookOpen size={20} style={{ color: 'var(--accent-teal)' }} /> ISO/IEC 27001:2022 & ISO/IEC 42001:2023 Readiness
          </h1>
          <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
            Dual ISMS / AIMS programme workspace · Independent per-standard decisions · Version-pinned auditor packs
          </p>
        </div>
        {detail && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => exportSoA('ISO/IEC 27001:2022')} className="btn-secondary text-xs flex items-center gap-1">
              <Download size={13} /> Export 27001 SoA
            </button>
            <button type="button" onClick={() => exportSoA('ISO/IEC 42001:2023')} className="btn-secondary text-xs flex items-center gap-1">
              <Download size={13} /> Export 42001 SoA
            </button>
            <button type="button" onClick={exportPack} className="btn-primary text-xs flex items-center gap-1">
              <FileText size={13} /> Export Auditor Pack
            </button>
          </div>
        )}
      </div>

      {detail && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="panel p-4" style={{ borderTop: '3px solid var(--accent-grc)' }}>
              <div className="text-xs font-semibold text-blue-300">ISMS — ISO/IEC 27001:2022</div>
              <div className="text-2xl font-bold mt-1">
                {(detail.readinessSummary as Record<string, number>).ismsSupported} / {(detail.readinessSummary as Record<string, number>).ismsTotal} Supported
              </div>
              <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>{String(detail.scope_isms)}</p>
            </div>
            <div className="panel p-4" style={{ borderTop: '3px solid var(--accent-ai)' }}>
              <div className="text-xs font-semibold text-purple-300">AIMS — ISO/IEC 42001:2023</div>
              <div className="text-2xl font-bold mt-1">
                {(detail.readinessSummary as Record<string, number>).aimsSupported} / {(detail.readinessSummary as Record<string, number>).aimsTotal} Supported
              </div>
              <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>{String(detail.scope_aims)}</p>
            </div>
          </div>

          <div className="panel p-4">
            <h2 className="text-sm font-semibold mt-0 mb-3">Dual-Standard Statements of Applicability ({programmes.length} active programme)</h2>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="p-2.5">Standard</th>
                  <th className="p-2.5">Clause</th>
                  <th className="p-2.5">Control Title</th>
                  <th className="p-2.5">Implementation</th>
                  <th className="p-2.5">Decision Status</th>
                </tr>
              </thead>
              <tbody>
                {((detail.soaEntries as Array<Record<string, unknown>>) || []).map((e) => (
                  <tr key={String(e.id)} className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="p-2.5 font-mono">{String(e.standard_code)}</td>
                    <td className="p-2.5 font-mono font-semibold">{String(e.clause_ref)}</td>
                    <td className="p-2.5">{String(e.control_title)}</td>
                    <td className="p-2.5 uppercase">{String(e.implementation_status)}</td>
                    <td className="p-2.5">
                      <span
                        className="badge uppercase"
                        style={{
                          borderColor: e.decision_status === 'supported' ? '#22C55E' : '#F59E0B',
                        }}
                      >
                        {String(e.decision_status)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {exportPreview && (
        <div className="panel p-4 space-y-2">
          <div className="flex justify-between items-center text-xs">
            <strong>Version-Pinned Export Payload (SHA-256 Verified)</strong>
            <button type="button" onClick={() => setExportPreview(null)} className="btn-secondary text-[11px] py-1 px-2">Close</button>
          </div>
          <pre className="text-[11px] overflow-x-auto max-h-64 p-3 rounded bg-black/40 m-0">{exportPreview}</pre>
        </div>
      )}
    </div>
  );
};
