import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  RotateCcw, ZoomIn, ZoomOut, Table as TableIcon, Box, Layers,
  Search, ChevronLeft, ChevronRight, Sparkles, GitBranch,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';

interface AtlasNode {
  id: string;
  entityType: 'Domain' | 'Control' | 'FocalDocument' | 'Risk' | 'Threat' | 'Asset' | 'Evidence' | string;
  entityId: string;
  label: string;
  domain: string | null;
  domainId?: string;
  module: string;
  metadata?: Record<string, unknown>;
}

interface AtlasEdge {
  id: string;
  source: string;
  target: string;
  relationship: string;
  colorBucket?: 'domain' | 'strm' | 'risk' | 'threat' | 'evidence';
}

interface NodePos3D {
  x: number;
  y: number;
  z: number;
  baseR: number;
}

const TYPE_COLORS: Record<string, string> = {
  Domain: '#22D3EE',
  Control: '#3B82F6',
  FocalDocument: '#14B8A6',
  Risk: '#EF4444',
  Threat: '#F59E0B',
  Asset: '#38BDF8',
  Evidence: '#10B981',
};

const EDGE_COLORS: Record<string, string> = {
  domain: 'rgba(56, 189, 248, 0.14)',
  strm: 'rgba(20, 184, 166, 0.45)',
  risk: 'rgba(239, 68, 68, 0.5)',
  threat: 'rgba(245, 158, 11, 0.5)',
  evidence: 'rgba(139, 92, 246, 0.55)',
  highlight: 'rgba(34, 211, 238, 0.85)',
};

const QUICK_STRADDLE_FDS = [
  { fdi: 'AICPA_TSC_2017', label: 'SOC 2' },
  { fdi: 'ISO_27001_2022', label: 'ISO 27001' },
  { fdi: 'US_HIPAA', label: 'HIPAA' },
  { fdi: 'US_CMMC_2.0_L2', label: 'CMMC L2' },
  { fdi: 'NIST_CSF_2.0', label: 'NIST CSF 2.0' },
  { fdi: 'EU_AI_ACT', label: 'EU AI Act' },
];

export const ControlAtlasPage: React.FC = () => {
  const [searchParams] = useSearchParams();

  const [viewMode, setViewMode] = useState<'3d' | '2d' | 'table'>('3d');
  const [nodes, setNodes] = useState<AtlasNode[]>([]);
  const [edges, setEdges] = useState<AtlasEdge[]>([]);
  const [dynamicEdges, setDynamicEdges] = useState<AtlasEdge[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadSource, setLoadSource] = useState<string>('');

  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [domainFilter, setDomainFilter] = useState('');
  const [showFds, setShowFds] = useState(true);
  const [showRisks, setShowRisks] = useState(true);
  const [showThreats, setShowThreats] = useState(true);

  // Straddled Cross-Framework Highlight Mode (2+ Focal Documents)
  const [selectedFdis, setSelectedFdis] = useState<string[]>([]);
  const [straddledControlIds, setStraddledControlIds] = useState<Set<string>>(new Set());
  const [straddleElapsedMs, setStraddleElapsedMs] = useState<number | null>(null);

  const [selectedNode, setSelectedNode] = useState<AtlasNode | null>(null);
  const [neighborhoodLoading, setNeighborhoodLoading] = useState(false);
  const [tablePage, setTablePage] = useState(1);
  const tablePageSize = 50;

  // Refs decoupled from React state for 60 FPS Canvas rendering
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraRef = useRef({ rotX: 0.32, rotY: 0.45, zoom: 1, panX: 0, panY: 0 });
  const dragRef = useRef({ active: false, button: 0, x: 0, y: 0, moved: false });
  const hoveredIdRef = useRef<string | null>(null);
  const projectedRef = useRef<Array<{ node: AtlasNode; sx: number; sy: number; r: number; depth: number }>>([]);
  const sizeRef = useRef({ width: 900, height: 540 });
  const rafRef = useRef<number | null>(null);

  // Hydrate from GET /api/graph/atlas (M3) or richly fall back to M1 SCF 2026.3 endpoints
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      setLoading(true);
      try {
        const res = await apiFetch<{
          nodes?: AtlasNode[];
          edges?: AtlasEdge[];
          totalPermittedNodes?: number;
        }>('/api/graph/atlas?maxNodes=2500');

        // If M3 full SCF Atlas is active (>= 500 nodes), use directly
        if (res.nodes && res.nodes.length >= 500) {
          if (!cancelled) {
            setNodes(res.nodes);
            setEdges(res.edges || []);
            setLoadSource('M3 Atlas API');
            setLoading(false);
          }
          return;
        }
      } catch {
        // fall through to M1 hydration
      }

      // Rich M1 SCF 2026.3 Hydration: 34 domains + 1,591 controls + 270 FDs + 65 Risks + 45 Threats
      try {
        const [domRes, fdRes, riskRes, threatRes, page1] = await Promise.all([
          apiFetch<{ items: Array<{ identifier?: string; domain_identifier?: string; domain_name: string }> }>('/api/grc/scf/domains').catch(() => ({ items: [] })),
          apiFetch<{ items: Array<{ fdi: string; fdn: string; geography: string }> }>('/api/grc/scf/focal-documents').catch(() => ({ items: [] })),
          apiFetch<{ items: Array<{ risk_id: string; risk_name: string; risk_grouping: string }> }>('/api/grc/scf/risk-catalog').catch(() => ({ items: [] })),
          apiFetch<{ items: Array<{ threat_id: string; threat_name: string; threat_grouping: string }> }>('/api/grc/scf/threat-catalog').catch(() => ({ items: [] })),
          apiFetch<{ total: number; items: Array<{ scf_id: string; domain_id: string; domain_name: string; control_name: string; legacy_scf_id: string; relative_weighting: number }> }>(
            '/api/grc/scf/catalog/controls?page=1&pageSize=200'
          ).catch(() => ({ total: 0, items: [] })),
        ]);

        const totalControls = page1.total || 0;
        const remainingPages = Math.min(9, Math.ceil(totalControls / 200));
        const extraPromises: Array<Promise<{ items: typeof page1.items }>> = [];
        for (let p = 2; p <= remainingPages; p++) {
          extraPromises.push(
            apiFetch<{ items: typeof page1.items }>(`/api/grc/scf/catalog/controls?page=${p}&pageSize=200`).catch(() => ({
              items: [],
            }))
          );
        }
        const extraPages = await Promise.all(extraPromises);
        const allControls = [...page1.items, ...extraPages.flatMap((ep) => ep.items)];

        if (cancelled) return;

        const builtNodes: AtlasNode[] = [];
        const builtEdges: AtlasEdge[] = [];

        for (const d of domRes.items || []) {
          const domId = d.identifier ?? d.domain_identifier;
          if (!domId) continue;
          builtNodes.push({
            id: `dom:${domId}`,
            entityType: 'Domain',
            entityId: domId,
            label: `${domId} — ${d.domain_name}`,
            domain: d.domain_name,
            domainId: domId,
            module: 'scf',
          });
        }

        for (const c of allControls) {
          const cid = `ctrl:${c.scf_id}`;
          builtNodes.push({
            id: cid,
            entityType: 'Control',
            entityId: c.scf_id,
            label: `${c.scf_id} — ${c.control_name}`,
            domain: c.domain_name,
            domainId: c.domain_id,
            module: 'scf',
            metadata: { legacyId: c.legacy_scf_id, weight: c.relative_weighting },
          });
          builtEdges.push({
            id: `e:dom:${c.domain_id}:${c.scf_id}`,
            source: `dom:${c.domain_id}`,
            target: cid,
            relationship: 'IN_DOMAIN',
            colorBucket: 'domain',
          });
        }

        for (const fd of fdRes.items || []) {
          builtNodes.push({
            id: `fd:${fd.fdi}`,
            entityType: 'FocalDocument',
            entityId: fd.fdi,
            label: `${fd.fdi} — ${fd.fdn}`,
            domain: fd.geography || 'Global',
            module: 'strm',
          });
        }

        for (const r of riskRes.items || []) {
          builtNodes.push({
            id: `risk:${r.risk_id}`,
            entityType: 'Risk',
            entityId: r.risk_id,
            label: `${r.risk_id} — ${r.risk_name}`,
            domain: r.risk_grouping,
            module: 'risk',
          });
        }

        for (const t of threatRes.items || []) {
          builtNodes.push({
            id: `threat:${t.threat_id}`,
            entityType: 'Threat',
            entityId: t.threat_id,
            label: `${t.threat_id} — ${t.threat_name}`,
            domain: t.threat_grouping,
            module: 'threat',
          });
        }

        setNodes(builtNodes);
        setEdges(builtEdges);
        setLoadSource('SCF 2026.3 Catalog (M1)');
      } catch (err) {
        console.error('ControlAtlas hydrate failed:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  // Straddled Cross-Framework Highlight query
  useEffect(() => {
    if (selectedFdis.length < 2) {
      setStraddledControlIds(new Set());
      setStraddleElapsedMs(null);
      return;
    }
    let cancelled = false;
    apiFetch<{ controls: Array<{ scf_id: string }>; elapsedMs?: number }>(
      `/api/grc/scf/catalog/strm-query?fdis=${encodeURIComponent(selectedFdis.join(','))}&mode=intersection`
    )
      .then((res) => {
        if (cancelled) return;
        setStraddledControlIds(new Set((res.controls || []).map((c) => `ctrl:${c.scf_id}`)));
        setStraddleElapsedMs(res.elapsedMs ?? null);
      })
      .catch(() => {
        if (!cancelled) setStraddledControlIds(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [selectedFdis]);

  // Pre-build lowercase search index in useMemo for <100ms instant filtering
  const searchIndex = useMemo(() => {
    return nodes.map((n) => ({
      node: n,
      haystack: `${n.entityId} ${n.label} ${n.domain || ''} ${n.domainId || ''} ${n.entityType} ${String(n.metadata?.legacyId || '')}`.toLowerCase(),
    }));
  }, [nodes]);

  const { filteredNodes, filterElapsedMs } = useMemo(() => {
    const t0 = performance.now();
    const q = search.trim().toLowerCase();
    const out: AtlasNode[] = [];
    for (let i = 0; i < searchIndex.length; i++) {
      const entry = searchIndex[i];
      const n = entry.node;
      if (n.entityType === 'FocalDocument' && !showFds) continue;
      if (n.entityType === 'Risk' && !showRisks) continue;
      if (n.entityType === 'Threat' && !showThreats) continue;
      if (domainFilter && n.domainId !== domainFilter && n.domain !== domainFilter) continue;
      if (q && !entry.haystack.includes(q)) continue;
      out.push(n);
    }
    return { filteredNodes: out, filterElapsedMs: Number((performance.now() - t0).toFixed(2)) };
  }, [searchIndex, search, domainFilter, showFds, showRisks, showThreats]);

  const domainOptions = useMemo(() => {
    return nodes
      .filter((n) => n.entityType === 'Domain')
      .map((n) => ({ id: n.entityId, label: n.label }))
      .sort((a, b) => (a.id || '').localeCompare(b.id || ''));
  }, [nodes]);

  // 34-Domain Fibonacci sphere (3D) or radial ring (2D) + outer orbital rings for FDs/Risks/Threats
  const positionMap = useMemo(() => {
    const map = new Map<string, NodePos3D>();
    const domainNodes = nodes.filter((n) => n.entityType === 'Domain');
    const domainCenters = new Map<string, { x: number; y: number; z: number }>();
    const dn = Math.max(1, domainNodes.length);

    domainNodes.forEach((d, idx) => {
      if (viewMode === '2d') {
        const angle = (idx / dn) * Math.PI * 2;
        const r = 165;
        const pos = { x: r * Math.cos(angle), y: r * Math.sin(angle), z: 0 };
        domainCenters.set(d.entityId, pos);
        map.set(d.id, { ...pos, baseR: 8 });
      } else {
        const phi = Math.acos(1 - (2 * (idx + 0.5)) / dn);
        const theta = Math.PI * (1 + Math.sqrt(5)) * idx;
        const r = 165;
        const pos = {
          x: r * Math.sin(phi) * Math.cos(theta),
          y: r * Math.sin(phi) * Math.sin(theta),
          z: r * Math.cos(phi),
        };
        domainCenters.set(d.entityId, pos);
        map.set(d.id, { ...pos, baseR: 8 });
      }
    });

    const controlsByDomain = new Map<string, AtlasNode[]>();
    const fds: AtlasNode[] = [];
    const risks: AtlasNode[] = [];
    const threats: AtlasNode[] = [];
    const others: AtlasNode[] = [];

    for (const n of nodes) {
      if (n.entityType === 'Domain') continue;
      if (n.entityType === 'Control') {
        const key = n.domainId || 'GOV';
        const list = controlsByDomain.get(key) || [];
        list.push(n);
        controlsByDomain.set(key, list);
      } else if (n.entityType === 'FocalDocument') {
        fds.push(n);
      } else if (n.entityType === 'Risk') {
        risks.push(n);
      } else if (n.entityType === 'Threat') {
        threats.push(n);
      } else {
        others.push(n);
      }
    }

    // Orbit child controls tightly around their parent domain hub
    for (const [domId, list] of controlsByDomain.entries()) {
      const center = domainCenters.get(domId) || { x: 0, y: 0, z: 0 };
      const cn = Math.max(1, list.length);
      list.forEach((c, idx) => {
        const angle = (idx / cn) * Math.PI * 2 * 3;
        const haloR = 16 + (idx % 4) * 7;
        const zOff = viewMode === '3d' ? Math.cos(idx * 1.7) * 20 : 0;
        map.set(c.id, {
          x: center.x + Math.cos(angle) * haloR,
          y: center.y + Math.sin(angle) * haloR,
          z: center.z + zOff,
          baseR: 3.1,
        });
      });
    }

    // Outer orbital ring for 270 Focal Documents
    const fdN = Math.max(1, fds.length);
    fds.forEach((fd, idx) => {
      const a = (idx / fdN) * Math.PI * 2;
      const r = 270;
      map.set(fd.id, {
        x: r * Math.cos(a),
        y: r * Math.sin(a),
        z: viewMode === '3d' ? Math.sin(a * 3) * 45 : 0,
        baseR: 3.6,
      });
    });

    // Outer orbital ring for 65 Risks
    const rN = Math.max(1, risks.length);
    risks.forEach((rk, idx) => {
      const a = (idx / rN) * Math.PI * 2;
      const r = 315;
      map.set(rk.id, {
        x: r * Math.cos(a),
        y: r * Math.sin(a),
        z: viewMode === '3d' ? 75 * Math.cos(a * 2) : 0,
        baseR: 4.5,
      });
    });

    // Outer orbital ring for 45 Threats
    const tN = Math.max(1, threats.length);
    threats.forEach((th, idx) => {
      const a = (idx / tN) * Math.PI * 2;
      const r = 350;
      map.set(th.id, {
        x: r * Math.cos(a),
        y: r * Math.sin(a),
        z: viewMode === '3d' ? -75 * Math.sin(a * 2) : 0,
        baseR: 4.5,
      });
    });

    others.forEach((o, idx) => {
      const a = (idx / Math.max(1, others.length)) * Math.PI * 2;
      map.set(o.id, { x: 110 * Math.cos(a), y: 110 * Math.sin(a), z: 0, baseR: 4.5 });
    });

    return map;
  }, [nodes, viewMode]);

  // Progressive neighborhood expansion on node select
  const expandNeighborhood = useCallback(async (node: AtlasNode) => {
    setSelectedNode(node);
    setNeighborhoodLoading(true);
    try {
      const res = await apiFetch<{ edges?: AtlasEdge[] }>(
        `/api/graph/neighborhood?nodeId=${encodeURIComponent(node.id)}`
      );
      if (res.edges && res.edges.length > 0) {
        setDynamicEdges(res.edges);
        setNeighborhoodLoading(false);
        return;
      }
    } catch {
      // fallback to M1 control detail endpoint
    }

    if (node.entityType === 'Control') {
      try {
        const detail = await apiFetch<{
          mappings?: Array<{ fdi: string; citation_code: string }>;
          elevatedRisks?: Array<{ risk_id: string; likelihood: string }>;
          elevatedThreats?: Array<{ threat_id: string; likelihood: string }>;
        }>(`/api/grc/scf/catalog/controls/${encodeURIComponent(node.entityId)}`);

        const nextEdges: AtlasEdge[] = [];
        const seenFdi = new Set<string>();
        for (const m of detail.mappings || []) {
          if (seenFdi.has(m.fdi)) continue;
          seenFdi.add(m.fdi);
          nextEdges.push({
            id: `dyn:strm:${node.id}:${m.fdi}`,
            source: node.id,
            target: `fd:${m.fdi}`,
            relationship: `SATISFIES (${m.citation_code})`,
            colorBucket: 'strm',
          });
        }
        for (const r of (detail.elevatedRisks || []).slice(0, 12)) {
          nextEdges.push({
            id: `dyn:rsk:${node.id}:${r.risk_id}`,
            source: node.id,
            target: `risk:${r.risk_id}`,
            relationship: `MITIGATES (${r.likelihood})`,
            colorBucket: 'risk',
          });
        }
        for (const t of (detail.elevatedThreats || []).slice(0, 10)) {
          nextEdges.push({
            id: `dyn:thr:${node.id}:${t.threat_id}`,
            source: node.id,
            target: `threat:${t.threat_id}`,
            relationship: `COUNTERS (${t.likelihood})`,
            colorBucket: 'threat',
          });
        }
        setDynamicEdges(nextEdges);
      } catch {
        setDynamicEdges([]);
      }
    } else {
      setDynamicEdges([]);
    }
    setNeighborhoodLoading(false);
  }, []);

  // Sync table page to selected node when jumping
  const jumpTableToSelected = () => {
    if (!selectedNode) return;
    const idx = filteredNodes.findIndex((n) => n.id === selectedNode.id);
    if (idx >= 0) {
      setTablePage(Math.floor(idx / tablePageSize) + 1);
      setViewMode('table');
    }
  };

  // ResizeObserver for crisp HiDPI Canvas
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        sizeRef.current = { width: Math.floor(rect.width), height: Math.floor(rect.height) };
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode]);

  // Decoupled requestAnimationFrame Canvas 2D renderer
  const renderDataRef = useRef({
    filteredNodes,
    allEdges: [...edges, ...dynamicEdges],
    positionMap,
    viewMode,
    selectedNode,
    straddledControlIds,
    hasSearch: search.trim().length > 0,
  });
  renderDataRef.current = {
    filteredNodes,
    allEdges: [...edges, ...dynamicEdges],
    positionMap,
    viewMode,
    selectedNode,
    straddledControlIds,
    hasSearch: search.trim().length > 0,
  };

  useEffect(() => {
    if (viewMode === 'table') return;
    let active = true;

    const drawFrame = () => {
      if (!active) return;
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        const { width, height } = sizeRef.current;
        if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
          canvas.width = Math.floor(width * dpr);
          canvas.height = Math.floor(height * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = '#061329';
          ctx.fillRect(0, 0, width, height);

          const { rotX, rotY, zoom, panX, panY } = cameraRef.current;
          const {
            filteredNodes: visNodes,
            allEdges,
            positionMap: posMap,
            viewMode: mode,
            selectedNode: selNode,
            straddledControlIds: straddled,
            hasSearch,
          } = renderDataRef.current;

          const cosY = Math.cos(rotY);
          const sinY = Math.sin(rotY);
          const cosX = Math.cos(rotX);
          const sinX = Math.sin(rotX);
          const cx = width / 2 + panX;
          const cy = height / 2 + panY;

          const visIdSet = new Set<string>();
          const screenCoords = new Map<string, { sx: number; sy: number; r: number; depth: number }>();
          const projectedList: Array<{ node: AtlasNode; sx: number; sy: number; r: number; depth: number }> = [];

          for (let i = 0; i < visNodes.length; i++) {
            const node = visNodes[i];
            const p = posMap.get(node.id);
            if (!p) continue;
            visIdSet.add(node.id);
            let sx: number;
            let sy: number;
            let scale: number;
            let depth: number;
            if (mode === '2d') {
              scale = zoom;
              sx = cx + p.x * scale;
              sy = cy + p.y * scale;
              depth = 0;
            } else {
              const x1 = p.x * cosY - p.z * sinY;
              const z1 = p.x * sinY + p.z * cosY;
              const y2 = p.y * cosX - z1 * sinX;
              const z2 = p.y * sinX + z1 * cosX;
              const fov = 680;
              scale = (fov / (fov + z2 + 340)) * zoom;
              sx = cx + x1 * scale;
              sy = cy + y2 * scale;
              depth = z2;
            }
            const r = Math.max(2, p.baseR * Math.max(0.55, scale));
            screenCoords.set(node.id, { sx, sy, r, depth });
            projectedList.push({ node, sx, sy, r, depth });
          }

          projectedList.sort((a, b) => b.depth - a.depth);
          projectedRef.current = projectedList;

          // Build 1-hop neighbor set for selected node
          const neighborIds = new Set<string>();
          if (selNode) {
            neighborIds.add(selNode.id);
            for (const e of allEdges) {
              if (e.source === selNode.id) neighborIds.add(e.target);
              if (e.target === selNode.id) neighborIds.add(e.source);
            }
          }

          // Batched edge rendering by color bucket
          const buckets: Record<string, Array<[number, number, number, number]>> = {
            domain: [],
            strm: [],
            risk: [],
            threat: [],
            evidence: [],
            highlight: [],
          };

          for (let i = 0; i < allEdges.length; i++) {
            const e = allEdges[i];
            const s = screenCoords.get(e.source);
            const t = screenCoords.get(e.target);
            if (!s || !t) continue;
            if (selNode && (e.source === selNode.id || e.target === selNode.id)) {
              const bKey = e.colorBucket && e.colorBucket !== 'domain' ? e.colorBucket : 'highlight';
              buckets[bKey].push([s.sx, s.sy, t.sx, t.sy]);
            } else if (!selNode && e.colorBucket === 'domain') {
              buckets.domain.push([s.sx, s.sy, t.sx, t.sy]);
            }
          }

          for (const [bucketKey, segs] of Object.entries(buckets)) {
            if (segs.length === 0) continue;
            ctx.beginPath();
            ctx.strokeStyle = EDGE_COLORS[bucketKey] || EDGE_COLORS.domain;
            ctx.lineWidth = bucketKey === 'domain' ? 0.65 : 1.4;
            for (let i = 0; i < segs.length; i++) {
              const [x1, y1, x2, y2] = segs[i];
              ctx.moveTo(x1, y1);
              ctx.lineTo(x2, y2);
            }
            ctx.stroke();
          }

          // Draw nodes
          const straddleActive = straddled.size > 0;
          const hoveredId = hoveredIdRef.current;

          for (let i = 0; i < projectedList.length; i++) {
            const item = projectedList[i];
            const isSel = selNode?.id === item.node.id;
            const isHover = hoveredId === item.node.id;
            const isNeighbor = selNode ? neighborIds.has(item.node.id) : false;
            const isStraddled = straddleActive && straddled.has(item.node.id);

            let alpha = 0.88;
            if (straddleActive && !isStraddled && item.node.entityType !== 'Domain') {
              alpha = 0.14;
            } else if (selNode && !isNeighbor) {
              alpha = 0.16;
            }

            ctx.globalAlpha = isSel || isHover || isStraddled ? 1 : alpha;
            ctx.beginPath();
            const radius = isSel ? item.r * 1.8 : isStraddled ? item.r * 1.6 : isHover ? item.r * 1.45 : item.r;
            ctx.arc(item.sx, item.sy, radius, 0, Math.PI * 2);
            ctx.fillStyle = isStraddled ? '#FACC15' : TYPE_COLORS[item.node.entityType] || '#8B5CF6';
            ctx.fill();

            if (isSel || isStraddled) {
              ctx.strokeStyle = isSel ? '#FFFFFF' : '#22D3EE';
              ctx.lineWidth = 1.8;
              ctx.stroke();
            }
          }

          // LOD Labels: ONLY 34 Domain hubs + hovered + selected + 1-hop neighbors + capped search matches
          ctx.globalAlpha = 1;
          let labelCount = 0;
          const maxLabels = 65;

          for (let i = projectedList.length - 1; i >= 0; i--) {
            if (labelCount >= maxLabels) break;
            const item = projectedList[i];
            const isDomain = item.node.entityType === 'Domain';
            const isSel = selNode?.id === item.node.id;
            const isHover = hoveredId === item.node.id;
            const isNeighbor = selNode ? neighborIds.has(item.node.id) : false;
            const isMatch = hasSearch && projectedList.length <= 35;

            if (isDomain || isSel || isHover || isNeighbor || isMatch) {
              ctx.fillStyle = isSel ? '#FFFFFF' : isDomain ? '#22D3EE' : '#E2E8F0';
              ctx.font = isSel || isDomain ? 'bold 10px sans-serif' : '10px sans-serif';
              const text = isDomain ? item.node.entityId : item.node.label.slice(0, 26);
              ctx.fillText(text, item.sx + item.r + 4, item.sy + 3);
              labelCount++;
            }
          }
        }
      }
      rafRef.current = window.requestAnimationFrame(drawFrame);
    };

    rafRef.current = window.requestAnimationFrame(drawFrame);
    return () => {
      active = false;
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, [viewMode]);

  const hitTest = (clientX: number, clientY: number): AtlasNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const list = projectedRef.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i];
      const dx = item.sx - x;
      const dy = item.sy - y;
      const hitR = item.r + 5;
      if (dx * dx + dy * dy <= hitR * hitR) {
        return item.node;
      }
    }
    return null;
  };

  const toggleStraddleFd = (fdi: string) => {
    setSelectedFdis((prev) => (prev.includes(fdi) ? prev.filter((x) => x !== fdi) : [...prev, fdi]));
  };

  const totalTablePages = Math.max(1, Math.ceil(filteredNodes.length / tablePageSize));
  const pagedTableNodes = filteredNodes.slice((tablePage - 1) * tablePageSize, tablePage * tablePageSize);
  const allCombinedEdges = useMemo(() => [...edges, ...dynamicEdges], [edges, dynamicEdges]);
  const selectedEdges = useMemo(
    () => (selectedNode ? allCombinedEdges.filter((e) => e.source === selectedNode.id || e.target === selectedNode.id) : []),
    [allCombinedEdges, selectedNode]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold m-0">SCF 2026.3 Control Atlas (1,591+ Node Knowledge Graph)</h1>
          <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
            {loading
              ? 'Hydrating 1,591 SCF controls + 34 domains + 270 Focal Documents + 65 Risks + 45 Threats...'
              : `Loaded ${nodes.length.toLocaleString()} nodes (${loadSource}) · Showing ${filteredNodes.length.toLocaleString()} nodes · Search latency: ${filterElapsedMs}ms`}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setViewMode('3d')} className={viewMode === '3d' ? 'btn-primary text-xs flex items-center gap-1' : 'btn-secondary text-xs flex items-center gap-1'}>
            <Box size={13} /> 3D Clustered
          </button>
          <button type="button" onClick={() => setViewMode('2d')} className={viewMode === '2d' ? 'btn-primary text-xs flex items-center gap-1' : 'btn-secondary text-xs flex items-center gap-1'}>
            <Layers size={13} /> 2D Ring
          </button>
          <button type="button" onClick={() => setViewMode('table')} className={viewMode === 'table' ? 'btn-primary text-xs flex items-center gap-1' : 'btn-secondary text-xs flex items-center gap-1'}>
            <TableIcon size={13} /> WCAG AA Table
          </button>
        </div>
      </div>

      {/* Filter & Instant Indexed Search Bar */}
      <div className="panel p-3 space-y-2.5 text-xs">
        <div className="flex flex-wrap gap-2.5 items-center">
          <div className="flex items-center gap-2 flex-1 min-w-56 px-3 py-1.5 rounded bg-black/30 border" style={{ borderColor: 'var(--border-subtle)' }}>
            <Search size={14} style={{ color: 'var(--text-secondary)' }} />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setTablePage(1);
              }}
              placeholder="Instant <100ms filter across 1,591 controls, domains, FDs, risks, threats..."
              className="bg-transparent border-0 text-xs text-white w-full outline-none"
            />
            <span className="text-[10px] font-mono text-emerald-300 shrink-0">{filterElapsedMs}ms</span>
          </div>

          <select
            aria-label="Filter Atlas by SCF Domain"
            value={domainFilter}
            onChange={(e) => {
              setDomainFilter(e.target.value);
              setTablePage(1);
            }}
            className="px-2.5 py-1.5 rounded bg-black/30 border text-xs text-white"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <option value="">All 34 Domains</option>
            {domainOptions.map((d) => (
              <option key={d.id} value={d.id}>{d.label}</option>
            ))}
          </select>

          <label className="flex items-center gap-1 cursor-pointer">
            <input type="checkbox" checked={showFds} onChange={(e) => setShowFds(e.target.checked)} /> FDs (270)
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input type="checkbox" checked={showRisks} onChange={(e) => setShowRisks(e.target.checked)} /> Risks (65)
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input type="checkbox" checked={showThreats} onChange={(e) => setShowThreats(e.target.checked)} /> Threats (45)
          </label>

          {viewMode !== 'table' && (
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => { cameraRef.current.zoom = Math.min(3, cameraRef.current.zoom + 0.2); }}
                className="btn-secondary p-1.5"
                title="Zoom In"
              >
                <ZoomIn size={13} />
              </button>
              <button
                type="button"
                onClick={() => { cameraRef.current.zoom = Math.max(0.4, cameraRef.current.zoom - 0.2); }}
                className="btn-secondary p-1.5"
                title="Zoom Out"
              >
                <ZoomOut size={13} />
              </button>
              <button
                type="button"
                onClick={() => {
                  cameraRef.current = { rotX: 0.32, rotY: 0.45, zoom: 1, panX: 0, panY: 0 };
                  setSelectedNode(null);
                  setDynamicEdges([]);
                }}
                className="btn-secondary p-1.5"
                title="Reset Camera"
              >
                <RotateCcw size={13} />
              </button>
            </div>
          )}
        </div>

        {/* Straddled Cross-Framework Highlight Mode */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <span className="text-[11px] font-semibold flex items-center gap-1 text-amber-300">
            <Sparkles size={12} /> Straddled Cross-Framework Mode (select 2+):
          </span>
          {QUICK_STRADDLE_FDS.map((fd) => {
            const active = selectedFdis.includes(fd.fdi);
            return (
              <button
                key={fd.fdi}
                type="button"
                onClick={() => toggleStraddleFd(fd.fdi)}
                className={`text-[11px] px-2 py-0.5 rounded-full border cursor-pointer ${
                  active ? 'bg-amber-400/20 border-amber-400 text-amber-200 font-semibold' : 'bg-white/5 border-white/15 text-slate-300'
                }`}
              >
                {fd.label}
              </button>
            );
          })}
          {selectedFdis.length >= 2 && (
            <span className="text-[11px] text-cyan-300 font-mono">
              {straddledControlIds.size} overlapping SCF controls highlighted in gold
              {straddleElapsedMs !== null ? ` (${straddleElapsedMs}ms)` : ''}
            </span>
          )}
        </div>
      </div>

      {/* Live region announcing filtered counts for WCAG 2.2 AA */}
      <div className="sr-only" role="status" aria-live="polite">
        Showing {filteredNodes.length} of {nodes.length} Control Atlas nodes.
      </div>

      {/* Main Atlas Canvas or Accessible Table + Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 panel overflow-hidden">
          {viewMode !== 'table' ? (
            <div ref={containerRef} className="relative w-full h-[540px]">
              <canvas
                ref={canvasRef}
                onMouseDown={(e) => {
                  dragRef.current = { active: true, button: e.button, x: e.clientX, y: e.clientY, moved: false };
                }}
                onMouseMove={(e) => {
                  if (dragRef.current.active) {
                    const dx = e.clientX - dragRef.current.x;
                    const dy = e.clientY - dragRef.current.y;
                    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragRef.current.moved = true;
                    dragRef.current.x = e.clientX;
                    dragRef.current.y = e.clientY;
                    if (viewMode === '3d' && !e.shiftKey) {
                      cameraRef.current.rotY += dx * 0.006;
                      cameraRef.current.rotX += dy * 0.006;
                    } else {
                      cameraRef.current.panX += dx;
                      cameraRef.current.panY += dy;
                    }
                  } else {
                    const hit = hitTest(e.clientX, e.clientY);
                    hoveredIdRef.current = hit ? hit.id : null;
                  }
                }}
                onMouseUp={(e) => {
                  const wasDrag = dragRef.current.moved;
                  dragRef.current.active = false;
                  if (!wasDrag) {
                    const hit = hitTest(e.clientX, e.clientY);
                    if (hit) expandNeighborhood(hit);
                  }
                }}
                onMouseLeave={() => {
                  dragRef.current.active = false;
                  hoveredIdRef.current = null;
                }}
                onWheel={(e) => {
                  e.preventDefault();
                  const delta = e.deltaY > 0 ? -0.1 : 0.1;
                  cameraRef.current.zoom = Math.max(0.4, Math.min(3.2, cameraRef.current.zoom + delta));
                }}
                className="w-full h-full block cursor-grab active:cursor-grabbing"
              />
              <div className="absolute bottom-3 left-3 flex flex-wrap gap-2 bg-black/70 px-3 py-1.5 rounded-lg text-[11px]">
                {['Domain', 'Control', 'FocalDocument', 'Risk', 'Threat'].map((type) => (
                  <span key={type} className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: TYPE_COLORS[type] }} /> {type}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col h-[540px]">
              <div className="overflow-auto flex-1">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b sticky top-0" style={{ background: 'var(--bg-secondary)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                      <th className="p-2.5">Type</th>
                      <th className="p-2.5">ID</th>
                      <th className="p-2.5">Label</th>
                      <th className="p-2.5">Domain / Group</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedTableNodes.map((n) => {
                      const isSel = selectedNode?.id === n.id;
                      return (
                        <tr
                          key={n.id}
                          tabIndex={0}
                          onClick={() => expandNeighborhood(n)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') expandNeighborhood(n);
                            if (e.key === 'Escape') setSelectedNode(null);
                          }}
                          className="border-b cursor-pointer hover:bg-white/5"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            background: isSel ? 'rgba(37, 99, 235, 0.22)' : 'transparent',
                          }}
                        >
                          <td className="p-2.5 font-semibold" style={{ color: TYPE_COLORS[n.entityType] || '#E2E8F0' }}>
                            {n.entityType}
                          </td>
                          <td className="p-2.5 font-mono">{n.entityId}</td>
                          <td className="p-2.5">{n.label}</td>
                          <td className="p-2.5" style={{ color: 'var(--text-secondary)' }}>{n.domain || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="p-2.5 border-t flex items-center justify-between text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>
                  Page {tablePage} of {totalTablePages} ({filteredNodes.length.toLocaleString()} nodes)
                </span>
                <div className="flex gap-1.5">
                  <button type="button" disabled={tablePage <= 1} onClick={() => setTablePage((p) => Math.max(1, p - 1))} className="btn-secondary text-xs py-1 px-2">
                    <ChevronLeft size={13} />
                  </button>
                  <button type="button" disabled={tablePage >= totalTablePages} onClick={() => setTablePage((p) => Math.min(totalTablePages, p + 1))} className="btn-secondary text-xs py-1 px-2">
                    <ChevronRight size={13} />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Progressive Neighborhood Inspector */}
        <div className="lg:col-span-4 panel p-4 space-y-3 text-xs max-h-[540px] overflow-y-auto">
          <div className="flex items-center justify-between">
            <span className="font-semibold uppercase tracking-wider text-[11px] flex items-center gap-1" style={{ color: 'var(--accent-cyan)' }}>
              <GitBranch size={13} /> Neighborhood Inspector
            </span>
            {selectedNode && viewMode !== 'table' && (
              <button type="button" onClick={jumpTableToSelected} className="btn-secondary text-[10px] py-0.5 px-2">
                Sync Table
              </button>
            )}
          </div>

          {!selectedNode ? (
            <p style={{ color: 'var(--text-secondary)' }}>
              Click any of the {nodes.length.toLocaleString()} nodes in the 3D/2D Atlas (or press Enter in the WCAG AA Table) to dynamically expand its 1-hop STRM crosswalks, Risk/Threat links, and domain edges.
            </p>
          ) : (
            <div className="space-y-3">
              <div>
                <span className="badge" style={{ background: TYPE_COLORS[selectedNode.entityType] || '#8B5CF6', color: '#fff' }}>
                  {selectedNode.entityType}
                </span>
                <h2 className="text-sm font-bold mt-2 mb-0">{selectedNode.label}</h2>
                <div className="text-[11px] font-mono mt-1" style={{ color: 'var(--text-secondary)' }}>
                  ID: {selectedNode.entityId} · Domain: {selectedNode.domain || '—'}
                </div>
                {selectedNode.entityType === 'Control' && (
                  <Link
                    to={`/controls?search=${encodeURIComponent(selectedNode.entityId)}`}
                    className="inline-block mt-1.5 text-cyan-400 no-underline hover:underline"
                  >
                    Open full SCF 2026.3 control detail →
                  </Link>
                )}
              </div>

              <div className="panel-secondary p-2.5 space-y-1.5">
                <div className="font-semibold">
                  1-Hop Neighborhood Edges ({selectedEdges.length}) {neighborhoodLoading && '· Expanding...'}
                </div>
                {selectedEdges.length === 0 ? (
                  <div style={{ color: 'var(--text-secondary)' }}>No direct edges expanded for this node.</div>
                ) : (
                  <ul className="space-y-1 pl-4 m-0 max-h-64 overflow-y-auto">
                    {selectedEdges.slice(0, 40).map((e) => {
                      const otherId = e.source === selectedNode.id ? e.target : e.source;
                      const other = nodes.find((n) => n.id === otherId);
                      return (
                        <li key={e.id}>
                          <span className="font-mono text-cyan-300">{e.relationship}</span> →{' '}
                          <button
                            type="button"
                            onClick={() => other && expandNeighborhood(other)}
                            className="bg-transparent border-0 p-0 text-left text-inherit hover:underline cursor-pointer"
                          >
                            {other?.label || otherId}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
