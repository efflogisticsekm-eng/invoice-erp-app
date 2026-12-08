import React, { useState, useEffect } from 'react';
import { Database, Search, Edit2, Trash2, Download, RefreshCw, X, Check, Save, Table, AlertTriangle, FileSpreadsheet, Upload } from 'lucide-react';
import axios from 'axios';
import * as XLSX from 'xlsx-js-style';
import ConsignorGroups from './ConsignorGroups';
import AsianUnloadingTab from './AsianUnloadingTab';

export default function DatabaseExplorer() {
  const [activeTable, setActiveTable] = useState('live_scanned_invoices'); // 'live_scanned_invoices', 'pod_register', 'all_invoices'
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

  // Search and Filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 15;

  // Edit Modal State
  const [editingRow, setEditingRow] = useState(null);
  const [editForm, setEditForm] = useState({});

  // Create Modal State
  const [creatingNew, setCreatingNew] = useState(false);
  const [createForm, setCreateForm] = useState({});

  // Bulk Upload State (paste-based — Vehicle Master
  const [bulkUploading, setBulkUploading] = useState(false);
  const [bulkData, setBulkData] = useState('');

  // Unloading Master validation warning shown inside the Add/Edit popup
  // { text, duplicateRow? }
  const [formWarning, setFormWarning] = useState(null);

  // Multi-select state
  const [selectedRows, setSelectedRows] = useState({});

  // Unloading Master: apply one Add/Edit to several consignors of the same consignee
  const [ulGroupOf, setUlGroupOf] = useState({});        // normalised consignor -> group name (Asian Paints / Birla Opus …)
  const [ulMultiSel, setUlMultiSel] = useState({});      // normalised consignor -> false when unticked (default ticked)
  const [ulExtra, setUlExtra] = useState([]);            // Add: consignors picked by hand (not yet having this consignee)
  const [ulExtraInput, setUlExtraInput] = useState('');
  const [ulBoxSel, setUlBoxSel] = useState([]);          // Add: box types ticked — ഒരേ rate-ൽ പല box types ഒരുമിച്ച് (EFF 05-12-2026 MD)

  // Bulk Upload state (Excel/CSV file based — Unloading Master & mapping tables)
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  const [fileBulkRows, setFileBulkRows] = useState([]);
  const [fileBulkBusy, setFileBulkBusy] = useState(false);

  // EFF 06-11-2026 (MD): EFF Freight Audit Dashboard-ലെ ഓരോ consignor-ന്റെ box types ("Box Types" tab, publish CSV)
  const [dashBox, setDashBox] = useState({});            // normalised consignor -> [box types]
  const loadDashBox = async () => {
    try {
      const baseUrl = import.meta.env.PROD ? '' : 'http://localhost:3001';
      const r = await axios.get(`${baseUrl}/api/explorer/box-types`);
      setDashBox(r.data.map || {});
    } catch { setDashBox({}); }
  };

  // Unique box types from loaded data (for Unloading Master picklist)
  const boxTypeOptions = React.useMemo(() => {
    if (activeTable !== 'unloading_master') return [];
    const types = [...new Set(rows.map(r => r.box_type).filter(Boolean))].sort();
    return types;
  }, [rows, activeTable]);

  useEffect(() => {
    setSearchTerm('');
    setFormWarning(null);
    setRows([]);
    fetchData();
    setSelectedRows({});
    if (activeTable === 'unloading_master') { loadUlGroups(); loadDashBox(); }
  }, [activeTable]);

  const loadUlGroups = async () => {
    try {
      const baseUrl = import.meta.env.PROD ? '' : 'http://localhost:3001';
      const r = await axios.get(`${baseUrl}/api/explorer/ul-groups`);
      const m = {};
      (r.data.groups || []).forEach(g => { m[String(g.consignor ?? '').trim().replace(/\s+/g, ' ').toLowerCase()] = g.group_name; });
      setUlGroupOf(m);
    } catch (e) { console.error('ul-groups', e); }
  };

  const resetUlMulti = () => { setUlMultiSel({}); setUlExtra([]); setUlExtraInput(''); setUlBoxSel([]); };

  const allUlConsignors = React.useMemo(() => {
    if (activeTable !== 'unloading_master') return [];
    const m = new Map();
    rows.forEach(r => { const c = String(r.consignor ?? '').trim().replace(/\s+/g, ' '); if (c && !m.has(c.toLowerCase())) m.set(c.toLowerCase(), c); });
    return [...m.values()].sort();
  }, [rows, activeTable]);

  // ── Unloading Master helpers ───────────────────────────────────────────────
  const normKey = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const unloadingKey = (r) => [r.consignor, r.consignee, r.rate_logic, r.box_type].map(normKey).join('|');

  // Returns the existing row that has the same Consignor→Consignee→Rate Logic→Box Type (ignores the row being edited)
  const findUnloadingDuplicate = (form, excludeId = null) => {
    const key = unloadingKey(form);
    return rows.find(r => r.id !== excludeId && unloadingKey(r) === key) || null;
  };

  // Returns a warning text if a mandatory field is missing, else null
  const unloadingMissingFields = (form) => {
    const missing = [];
    if (!normKey(form.consignor)) missing.push('Consignor');
    if (!normKey(form.consignee)) missing.push('Consignee');
    if (!normKey(form.rate_logic)) missing.push('Rate Logic');
    if (!normKey(form.box_type)) missing.push('Box Type');
    if (form.rate === '' || form.rate === null || form.rate === undefined || isNaN(Number(form.rate)) || Number(form.rate) < 0) missing.push('Rate');
    return missing.length ? `Cannot save — please enter ${missing.join(', ')}. (${missing.join(', ')} നൽകാതെ save ചെയ്യാൻ പറ്റില്ല)` : null;
  };

  const cleanUnloading = (form) => ({
    ...form,
    consignor: String(form.consignor ?? '').trim().replace(/\s+/g, ' '),
    consignee: String(form.consignee ?? '').trim().replace(/\s+/g, ' '),
    rate_logic: String(form.rate_logic ?? '').trim(),
    box_type: String(form.box_type ?? '').trim().replace(/\s+/g, ' '),
    rate: Number(form.rate)
  });

  // Other consignors that the same Add/Edit can be applied to (shown as a tick list in the popup)
  const ulOtherItems = (form, mode) => {
    const primary = normKey(form.consignor);
    const primaryGroup = ulGroupOf[primary];
    const items = new Map();
    const push = (consignor, data) => {
      const k = normKey(consignor);
      if (!k || k === primary || items.has(k)) return;
      const group = ulGroupOf[k] || null;
      items.set(k, { key: k, consignor: String(consignor).trim().replace(/\s+/g, ' '), group, locked: !!(group && group === primaryGroup), ...data });
    };
    if (mode === 'edit') {
      if (!editingRow) return [];
      const ok = [editingRow.consignee, editingRow.rate_logic, editingRow.box_type].map(normKey).join('|');
      rows.forEach(r => {
        if (r.id === editingRow.id) return;
        if ([r.consignee, r.rate_logic, r.box_type].map(normKey).join('|') !== ok) return;
        push(r.consignor, { rate: r.rate, exists: false });
      });
    } else {
      const ce = normKey(form.consignee);
      if (!ce) return [];
      const rl = normKey(form.rate_logic), bt = normKey(form.box_type);
      const byC = new Map();
      rows.forEach(r => {
        if (normKey(r.consignee) !== ce) return;
        const k = normKey(r.consignor);
        if (!byC.has(k)) byC.set(k, { consignor: r.consignor, list: [] });
        byC.get(k).list.push(r);
      });
      byC.forEach(({ consignor, list }) => {
        const ex = (rl && bt) ? list.find(r => normKey(r.rate_logic) === rl && normKey(r.box_type) === bt) : null;
        const types = list.map(r => `${r.box_type} ₹${r.rate}`).join(', ');
        push(consignor, { exists: !!ex, rate: ex ? ex.rate : null, types });
      });
      ulExtra.forEach(c => push(c, { exists: false, rate: null, types: '', manual: true }));
    }
    return [...items.values()].sort((a, b) => (a.group || '~').localeCompare(b.group || '~') || a.consignor.localeCompare(b.consignor));
  };

  const ulIsTicked = (it) => it.locked || (!it.exists && ulMultiSel[it.key] !== false);

  const ulToggle = (it, items) => {
    if (it.locked || it.exists) return;
    const val = !ulIsTicked(it);
    const next = { ...ulMultiSel };
    items.filter(x => x.key === it.key || (it.group && x.group === it.group)).forEach(x => { next[x.key] = val; });
    setUlMultiSel(next);
  };

  // Consignors to send for a multi save (primary first); null when only the single row needs saving
  const ulMultiTargets = (form, mode) => {
    const items = ulOtherItems(form, mode);
    const picked = items.filter(it => ulIsTicked(it) && !it.locked);
    if (!picked.length) return null;
    return [form.consignor, ...items.filter(ulIsTicked).map(it => it.consignor)];
  };

  const ulResultText = (results = []) => {
    const n = (a) => results.filter(r => r.action === a).length;
    const parts = [];
    if (n('added')) parts.push(`${n('added')} added`);
    if (n('updated')) parts.push(`${n('updated')} updated`);
    if (n('unchanged')) parts.push(`${n('unchanged')} already same`);
    if (n('exists')) parts.push(`${n('exists')} skipped (rate already exists — edit separately)`);
    return `Saved ${results.length} entr${results.length === 1 ? 'y' : 'ies'}: ${parts.join(', ')}.`;
  };

  const saveUlMulti = async (mode, form, consignors, boxTypes = null) => {
    const baseUrl = import.meta.env.PROD ? '' : 'http://localhost:3001';
    const c = cleanUnloading(form);
    const body = { mode, consignors, consignee: c.consignee, rate_logic: c.rate_logic, box_type: c.box_type, rate: c.rate };
    if (mode === 'add' && boxTypes && boxTypes.length) body.box_types = boxTypes;
    if (mode === 'edit') { body.primary_id = editingRow.id; body.original = { consignee: editingRow.consignee, rate_logic: editingRow.rate_logic, box_type: editingRow.box_type }; }
    const r = await axios.post(`${baseUrl}/api/explorer/unloading-multi`, body);
    return r.data.results || [];
  };

  // Box Type dropdown: Dashboard-ലെ ആ consignor(s)-ന്റെ box types ആദ്യം, പിന്നെ Unloading Master-ലെ മറ്റുള്ളവ
  const renderBoxTypeOptions = (form, mode) => {
    let cons = [form.consignor];
    try { cons = cons.concat(ulOtherItems(form, mode).filter(ulIsTicked).map(it => it.consignor)); } catch { /* ignore */ }
    const dash = [...new Set(cons.flatMap(c => dashBox[normKey(c)] || []))].sort((a, b) => a.localeCompare(b));
    const dashN = new Set(dash.map(normKey));
    const rest = boxTypeOptions.filter(bt => !dashN.has(normKey(bt)));
    const cur = String(form.box_type || '').trim();
    const extra = cur && !dashN.has(normKey(cur)) && !rest.some(bt => normKey(bt) === normKey(cur)) ? [cur] : [];
    const label = cons.filter(Boolean).length > 1 ? `Dashboard (${cons.filter(Boolean).length} consignors)` : `Dashboard (${form.consignor || '—'})`;
    return (
      <>
        <option value="">-- Select --</option>
        {dash.length > 0 && <optgroup label={label}>{dash.map(bt => <option key={'d' + bt} value={bt}>{bt}</option>)}</optgroup>}
        <optgroup label={dash.length > 0 ? 'മറ്റുള്ളവ' : (normKey(form.consignor) ? 'Dashboard-ൽ ഈ consignor-ന് box type ഇല്ല' : 'Box Types')}>
          {[...extra, ...rest].map(bt => <option key={'o' + bt} value={bt}>{bt}</option>)}
        </optgroup>
      </>
    );
  };

  // Add popup: Box Type multi-tick — tick ചെയ്ത എല്ലാ box types-നും ഒരേ rate-ൽ ഓരോ row (EFF 05-12-2026 MD)
  const ulBoxToggle = (bt, mode = 'add') => {
    setFormWarning(null);
    const has = ulBoxSel.some(x => normKey(x) === normKey(bt));
    const next = has ? ulBoxSel.filter(x => normKey(x) !== normKey(bt)) : [...ulBoxSel, bt];
    setUlBoxSel(next);
    if (mode === 'edit') {
      // Edit: row-ന്റെ സ്വന്തം box type tick-ൽ ഉണ്ടെങ്കിൽ അത് തന്നെ; ഇല്ലെങ്കിൽ ആദ്യം tick ചെയ്തത്
      const orig = editingRow?.box_type;
      const keepOrig = orig && next.some(x => normKey(x) === normKey(orig));
      setEditForm({ ...editForm, box_type: keepOrig ? orig : (next[0] || '') });
    } else {
      setCreateForm({ ...createForm, box_type: next[0] || '' });
    }
  };

  // ഇതേ Consignor + Consignee + Rate Logic-ൽ ഈ box type-ന് നിലവിലുള്ള row (Edit ചെയ്യുന്ന row ഒഴികെ)
  const ulExistingFor = (form, bt) => rows.find(r =>
    (!editingRow || r.id !== editingRow.id) &&
    normKey(r.consignor) === normKey(form.consignor) && normKey(r.consignee) === normKey(form.consignee) &&
    normKey(r.rate_logic) === normKey(form.rate_logic) && normKey(r.box_type) === normKey(bt)) || null;

  // Edit-ൽ ആ row-ന്റെ box type ഒഴികെ tick ചെയ്ത മറ്റ് box types (ഇവയ്ക്കും ഇതേ rate)
  const ulExtraBoxes = (form) => {
    const prim = normKey(form.box_type);
    const out = [];
    ulBoxSel.forEach(bt => { const v = String(bt ?? '').trim().replace(/\s+/g, ' '); if (v && normKey(v) !== prim && !out.some(x => normKey(x) === normKey(v))) out.push(v); });
    return out;
  };

  const saveUlExtraBoxes = async (form, consignors, boxes) => {
    const baseUrl = import.meta.env.PROD ? '' : 'http://localhost:3001';
    const c = cleanUnloading(form);
    const r = await axios.post(`${baseUrl}/api/explorer/unloading-multi`, { mode: 'add', upsert: true, consignors, consignee: c.consignee, rate_logic: c.rate_logic, box_type: boxes[0], box_types: boxes, rate: c.rate });
    return r.data.results || [];
  };

  const renderBoxTypeMultiPanel = (form, mode = 'add') => {
    let cons = [form.consignor];
    try { cons = cons.concat(ulOtherItems(form, mode).filter(ulIsTicked).map(it => it.consignor)); } catch { /* ignore */ }
    const dash = [...new Set(cons.flatMap(c => dashBox[normKey(c)] || []))].sort((a, b) => a.localeCompare(b));
    const dashN = new Set(dash.map(normKey));
    const restAll = boxTypeOptions.filter(bt => !dashN.has(normKey(bt)));
    // Edit ചെയ്യുന്ന row-ന്റെ box type list-ൽ ഇല്ലെങ്കിൽ ചേർക്കുക
    const own = mode === 'edit' ? String(editingRow?.box_type || '').trim() : '';
    const rest = own && !dashN.has(normKey(own)) && !restAll.some(bt => normKey(bt) === normKey(own)) ? [own, ...restAll] : restAll;
    const label = cons.filter(Boolean).length > 1 ? `Dashboard (${cons.filter(Boolean).length} consignors)` : `Dashboard (${form.consignor || '—'})`;
    const isSel = (bt) => ulBoxSel.some(x => normKey(x) === normKey(bt));
    const row = (bt, p) => {
      const ex = ulExistingFor(form, bt);
      const isOwn = own && normKey(own) === normKey(bt);
      return (
        <label key={p + bt} className={`flex items-center gap-2 px-3 py-1.5 text-xs cursor-pointer hover:bg-slate-900 ${isSel(bt) ? 'bg-slate-900/60' : ''}`}>
          <input type="checkbox" checked={isSel(bt)} onChange={() => ulBoxToggle(bt, mode)} className="accent-emerald-500" />
          <span className={isSel(bt) ? 'text-white font-semibold' : 'text-slate-300'}>{bt}</span>
          {isOwn && <span className="text-[9px] text-sky-400 font-bold">(ഈ row)</span>}
          {ex && <span className="ml-auto text-[10px] text-amber-400 font-bold whitespace-nowrap">നിലവിൽ ₹{ex.rate}</span>}
        </label>
      );
    };
    return (
      <div className="border border-slate-800 rounded-xl bg-slate-950 max-h-44 overflow-y-auto">
        <div className="sticky top-0 bg-slate-950 px-3 py-1.5 text-[10px] border-b border-slate-800 flex items-center justify-between gap-2">
          <span className="text-slate-400 truncate">{ulBoxSel.length ? <span className="text-emerald-400 font-bold">{ulBoxSel.join(', ')}</span> : 'ഒരേ rate ഉള്ള എല്ലാ box types-ഉം tick ചെയ്യാം'}</span>
          <span className="text-primary font-bold whitespace-nowrap">({ulBoxSel.length} selected)</span>
        </div>
        {dash.length > 0 && <div className="px-3 pt-1.5 pb-0.5 text-[9px] uppercase font-bold text-amber-300 tracking-wider">{label}</div>}
        {dash.map(bt => row(bt, 'd'))}
        <div className="px-3 pt-1.5 pb-0.5 text-[9px] uppercase font-bold text-slate-500 tracking-wider">{dash.length > 0 ? 'മറ്റുള്ളവ' : (normKey(form.consignor) ? 'Dashboard-ൽ ഈ consignor-ന് box type ഇല്ല' : 'Box Types')}</div>
        {rest.map(bt => row(bt, 'o'))}
      </div>
    );
  };

  const renderUlMultiPanel = (form, mode) => {
    const items = ulOtherItems(form, mode);
    const pickable = items.filter(it => !it.exists && !it.locked);
    const tickedCount = items.filter(ulIsTicked).length;
    const setAll = (val) => { const next = { ...ulMultiSel }; pickable.forEach(it => { next[it.key] = val; }); setUlMultiSel(next); };
    const addExtra = () => {
      const v = String(ulExtraInput).trim().replace(/\s+/g, ' ');
      if (!v) return;
      const real = allUlConsignors.find(c => c.toLowerCase() === v.toLowerCase());
      if (!real) { setFormWarning({ text: `"${v}" is not an existing consignor — pick from the list (copy-paste only, no typing new names).` }); return; }
      if (normKey(real) !== normKey(form.consignor) && !ulExtra.some(x => normKey(x) === normKey(real))) setUlExtra([...ulExtra, real]);
      setUlExtraInput('');
    };
    const primaryGroup = ulGroupOf[normKey(form.consignor)];
    return (
      <div className="border border-slate-800 rounded-xl bg-slate-950/50">
        <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between">
          <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
            {mode === 'edit' ? 'ഇതേ മാറ്റം ഈ Consignors-നും' : 'ഈ Consignee ഉള്ള മറ്റ് Consignors-നും add ചെയ്യുക'}
            <span className="ml-2 text-primary">({tickedCount} selected)</span>
          </span>
          {pickable.length > 1 && (
            <span className="space-x-2 text-[10px] font-bold">
              <button type="button" onClick={() => setAll(true)} className="text-emerald-400 hover:underline cursor-pointer">All</button>
              <button type="button" onClick={() => setAll(false)} className="text-slate-400 hover:underline cursor-pointer">None</button>
            </span>
          )}
        </div>
        {primaryGroup && (
          <div className="px-3 py-1.5 text-[10px] text-amber-300 border-b border-slate-800">{primaryGroup} group-ലെ എല്ലാ consignors-നും ഈ rate തനിയെ apply ആകും (group rule).</div>
        )}
        <div className="max-h-56 overflow-y-auto divide-y divide-slate-800/70">
          {items.length === 0 && (
            <div className="px-3 py-3 text-[11px] text-slate-500">{mode === 'edit' ? 'ഈ Consignee + Rate Logic + Box Type മറ്റൊരു consignor-നും ഇല്ല.' : (normKey(form.consignee) ? 'ഈ Consignee മറ്റൊരു consignor-നും ഇല്ല.' : 'Consignee നൽകിയാൽ list വരും.')}</div>
          )}
          {items.map(it => {
            const ticked = ulIsTicked(it);
            const diff = mode === 'edit' && it.rate != null && form.rate !== '' && form.rate != null && Number(it.rate) !== Number(editingRow?.rate);
            return (
              <label key={it.key} className={`flex items-start gap-2 px-3 py-2 text-xs ${it.locked || it.exists ? 'opacity-70' : 'cursor-pointer hover:bg-slate-900'}`}>
                <input type="checkbox" checked={ticked} disabled={it.locked || it.exists} onChange={() => ulToggle(it, items)} className="mt-0.5 accent-emerald-500" />
                <span className="flex-1 min-w-0">
                  <span className="text-white font-semibold">{it.consignor}</span>
                  {it.group && <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-800 text-[9px] text-amber-300 font-bold">{it.group}</span>}
                  {mode === 'edit' && <span className={`ml-2 font-bold ${diff ? 'text-red-400' : 'text-emerald-400'}`}>₹{it.rate}{diff ? ' (rate വ്യത്യാസം)' : ''}</span>}
                  {mode === 'add' && it.exists && <span className="ml-2 text-amber-400 font-bold">നിലവിലുണ്ട് ₹{it.rate} — Edit വഴി മാറ്റുക</span>}
                  {mode === 'add' && it.manual && <span className="ml-2 text-sky-400 font-bold">പുതിയ consignee</span>}
                  {mode === 'add' && it.types && !it.exists && <span className="block text-[10px] text-slate-500 truncate">നിലവിൽ: {it.types}</span>}
                  {it.locked && <span className="block text-[10px] text-slate-500">Group rule — ഒരുമിച്ച് മാറും</span>}
                </span>
              </label>
            );
          })}
        </div>
        {mode === 'add' && (
          <div className="px-3 py-2 border-t border-slate-800 flex gap-2">
            <input list="ul-all-consignors" value={ulExtraInput} onChange={e => setUlExtraInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addExtra(); } }} placeholder="മറ്റൊരു consignor ചേർക്കാൻ — list-ൽ നിന്ന് തിരഞ്ഞെടുക്കുക" className="flex-1 bg-slate-950 text-white border border-slate-800 rounded-lg px-2 py-1.5 text-[11px] focus:border-primary outline-none" />
            <datalist id="ul-all-consignors">{allUlConsignors.map(c => <option key={c} value={c} />)}</datalist>
            <button type="button" onClick={addExtra} className="px-3 py-1 bg-slate-800 text-white text-[11px] font-bold rounded-lg cursor-pointer hover:bg-slate-700">+ Add</button>
          </div>
        )}
      </div>
    );
  };

  const openEditFromDuplicate = (row) => {
    setCreatingNew(false);
    setCreateForm({});
    setFormWarning(null);
    startEdit(row);
  };

  const fetchData = async () => {
    if (activeTable === 'ul_consignor_groups') { setRows([]); setLoading(false); return; }
    setLoading(true);
    setError(null);
    try {
      const isProd = import.meta.env.PROD;
      const baseUrl = isProd ? '' : 'http://localhost:3001';
      const response = await axios.get(`${baseUrl}/api/explorer/data/${activeTable}`);
      setRows(response.data.data || []);
      setCurrentPage(1);
    } catch (err) {
      console.error(err);
      setError("Failed to load records from Supabase database table.");
    } finally {
      setLoading(false);
    }
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!editingRow) return;

    let payloadForm = editForm;
    if (activeTable === 'unloading_master') {
      const missing = unloadingMissingFields(editForm);
      if (missing) { setFormWarning({ text: missing }); return; }
      const dup = findUnloadingDuplicate(editForm, editingRow.id);
      if (dup) {
        setFormWarning({ text: `Another entry already exists for this Consignor → Consignee → Rate Logic → Box Type (Rate ₹${dup.rate}). Edit that entry instead of creating a second one.`, duplicateRow: dup });
        return;
      }
      payloadForm = cleanUnloading(editForm);
      const multi = ulMultiTargets(editForm, 'edit');
      const extraBoxes = ulExtraBoxes(editForm);
      if (multi || extraBoxes.length) {
        setLoading(true); setError(null); setMessage(null); setFormWarning(null);
        try {
          let results;
          if (multi) {
            results = await saveUlMulti('edit', editForm, multi);
          } else {
            const baseUrl = import.meta.env.PROD ? '' : 'http://localhost:3001';
            await axios.post(`${baseUrl}/api/explorer/update/${activeTable}`, { id: editingRow.id, ...payloadForm });
            results = [{ consignor: payloadForm.consignor, action: 'updated' }];
          }
          if (extraBoxes.length) {
            const more = await saveUlExtraBoxes(editForm, multi || [payloadForm.consignor], extraBoxes);
            results = results.concat(more);
          }
          setMessage(ulResultText(results));
          setEditingRow(null);
          resetUlMulti();
          fetchData();
        } catch (err) {
          console.error(err);
          setFormWarning({ text: (err.response?.data?.error || err.message) + (err.response?.data?.results?.length ? ` — ${ulResultText(err.response.data.results)}` : '') });
          setLoading(false);
          fetchData();
        }
        return;
      }
    }

    setLoading(true);
    setError(null);
    setMessage(null);
    setFormWarning(null);

    try {
      const isProd = import.meta.env.PROD;
      const baseUrl = isProd ? '' : 'http://localhost:3001';
      await axios.post(`${baseUrl}/api/explorer/update/${activeTable}`, {
        id: editingRow.id,
        ...payloadForm
      });
      setMessage("Record updated successfully!");
      setEditingRow(null);
      fetchData();
    } catch (err) {
      console.error(err);
      const dupId = err.response?.data?.duplicate_id;
      const dupRow = dupId ? rows.find(r => r.id === dupId) : null;
      setFormWarning({ text: err.response?.data?.error || err.message, duplicateRow: dupRow || undefined });
      setLoading(false);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();

    let payloadForm = createForm;
    if (activeTable === 'unloading_master') {
      const missing = unloadingMissingFields(createForm);
      if (missing) { setFormWarning({ text: missing }); return; }
      // tick ചെയ്ത box types (ഒന്നുമില്ലെങ്കിൽ single box_type)
      const boxList = [];
      (ulBoxSel.length ? ulBoxSel : [createForm.box_type]).forEach(bt => {
        const v = String(bt ?? '').trim().replace(/\s+/g, ' ');
        if (v && !boxList.some(x => normKey(x) === normKey(v))) boxList.push(v);
      });
      const dups = boxList.map(bt => findUnloadingDuplicate({ ...createForm, box_type: bt })).filter(Boolean);
      if (dups.length === boxList.length) {
        const dup = dups[0];
        setFormWarning({ text: boxList.length > 1
          ? `തിരഞ്ഞെടുത്ത എല്ലാ Box Types-ഉം നിലവിലുണ്ട് (${dups.map(d => `${d.box_type} ₹${d.rate}`).join(', ')}) — പുതിയത് ഉണ്ടാക്കാതെ Edit ചെയ്യുക.`
          : `This Consignor → Consignee → Rate Logic → Box Type already exists (Rate ₹${dup.rate}). A new entry is not allowed — please edit the existing one. (ഇത് നിലവിലുണ്ട് — പുതിയത് ഉണ്ടാക്കാതെ Edit ചെയ്യുക)`, duplicateRow: dup });
        return;
      }
      payloadForm = cleanUnloading(createForm);
      const multi = ulMultiTargets(createForm, 'add');
      if (multi || boxList.length > 1) {
        setLoading(true); setError(null); setMessage(null); setFormWarning(null);
        try {
          const results = await saveUlMulti('add', createForm, multi || [createForm.consignor], boxList);
          setMessage(ulResultText(results));
          setCreatingNew(false);
          setCreateForm({});
          resetUlMulti();
          fetchData();
        } catch (err) {
          console.error(err);
          setFormWarning({ text: (err.response?.data?.error || err.message) + (err.response?.data?.results?.length ? ` — ${ulResultText(err.response.data.results)}` : '') });
          setLoading(false);
          fetchData();
        }
        return;
      }
    }

    setLoading(true);
    setError(null);
    setMessage(null);
    setFormWarning(null);

    try {
      const isProd = import.meta.env.PROD;
      const baseUrl = isProd ? '' : 'http://localhost:3001';
      await axios.post(`${baseUrl}/api/explorer/create/${activeTable}`, payloadForm);
      setMessage("Record created successfully!");
      setCreatingNew(false);
      setCreateForm({});
      fetchData();
    } catch (err) {
      console.error(err);
      if (activeTable === 'unloading_master') {
        const dupId = err.response?.data?.duplicate_id;
        const dupRow = dupId ? rows.find(r => r.id === dupId) : null;
        setFormWarning({ text: err.response?.data?.error || err.message, duplicateRow: dupRow || undefined });
      } else {
        setError("Failed to create database record: " + (err.response?.data?.error || err.message));
      }
      setLoading(false);
    }
  };

  const handleBulkUpload = async (e) => {
    e.preventDefault();
    if (!bulkData.trim()) return;
    
    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      // Parse TSV (Tab Separated Values) or CSV
      const rows = bulkData.trim().split('\n').map(line => line.split(/\t|,/));
      const payload = [];

      for (const row of rows) {
        if (activeTable === 'vehicles') {
          if (row.length >= 2) {
            payload.push({
              vehicle_no: row[0]?.trim(),
              branch: row[1]?.trim(),
              vehicle_type: row[2]?.trim() || '',
              driver_name: row[3]?.trim() || null
            });
          }
        }
      }

      if (payload.length === 0) {
        throw new Error("No valid data found to upload. Ensure format is Correct.");
      }

      const isProd = import.meta.env.PROD;
      const baseUrl = isProd ? '' : 'http://localhost:3001';
      await axios.post(`${baseUrl}/api/explorer/create/${activeTable}`, payload);
      
      setMessage(`${payload.length} records bulk uploaded successfully!`);
      setBulkUploading(false);
      setBulkData('');
      fetchData();
    } catch (err) {
      console.error(err);
      setError("Failed to bulk upload records: " + (err.response?.data?.error || err.message));
      setLoading(false);
    }
  };

  const handleDelete = async (pkValue) => {
    if (!window.confirm("Are you sure you want to permanently delete this record from Supabase?")) return;

    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const isProd = import.meta.env.PROD;
      const baseUrl = isProd ? '' : 'http://localhost:3001';
      
      const payload = activeTable === 'customer_branch_mapping' 
        ? { original_customer_name: pkValue } 
        : { id: pkValue };
        
      await axios.post(`${baseUrl}/api/explorer/delete/${activeTable}`, payload);
      setMessage("Record permanently deleted.");
      fetchData();
    } catch (err) {
      console.error(err);
      setError("Failed to delete record: " + (err.response?.data?.error || err.message));
      setLoading(false);
    }
  };

  // Multi-select helpers
  const selectedIds = Object.keys(selectedRows).filter(k => selectedRows[k]).map(Number);

  // Delete selected rows
  const handleDeleteSelected = async () => {
    if (!selectedIds.length) return;
    if (!window.confirm(`Are you sure you want to delete ${selectedIds.length} selected records?`)) return;
    setLoading(true); setError(null); setMessage(null);
    let ok = 0; const bad = [];
    for (const id of selectedIds) {
      try {
        const isProd = import.meta.env.PROD;
        const baseUrl = isProd ? '' : 'http://localhost:3001';
        const payload = activeTable === 'customer_branch_mapping'
          ? { original_customer_name: rows.find(r => r.id === id)?.customer_name }
          : { id };
        await axios.post(`${baseUrl}/api/explorer/delete/${activeTable}`, payload);
        ok++;
      } catch (e) { bad.push(`#${id}: ${e.response?.data?.error || e.message}`); }
    }
    setSelectedRows({});
    setMessage(`${ok} record(s) deleted.` + (bad.length ? ` ${bad.length} failed.` : ''));
    if (bad.length) setError(bad.join(' | '));
    fetchData();
  };

  // Bulk Upload handler
  const handleBulkFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const wb = XLSX.read(evt.target.result, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const jsonData = XLSX.utils.sheet_to_json(ws, { defval: '' });
        setFileBulkRows(jsonData);
        setShowBulkUpload(true);
        setMessage(`${jsonData.length} rows parsed from file. Review and click Upload.`);
      } catch (err) {
        setError("Failed to parse file: " + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  const handleBulkUploadSubmit = async () => {
    if (!fileBulkRows.length) return;
    if (!window.confirm(`Upload ${fileBulkRows.length} rows to ${activeTable}?`)) return;
    setFileBulkBusy(true); setError(null); setMessage(null);
    let ok = 0; const bad = [];
    const isProd = import.meta.env.PROD;
    const baseUrl = isProd ? '' : 'http://localhost:3001';
    for (const row of fileBulkRows) {
      try {
        const clean = { ...row };
        delete clean.id; delete clean.created_at; // never carry over ids from exported files
        await axios.post(`${baseUrl}/api/explorer/create/${activeTable}`, clean);
        ok++;
      } catch (e) { bad.push(e.response?.data?.error || e.message); }
    }
    setFileBulkBusy(false);
    setMessage(`${ok} rows uploaded successfully.` + (bad.length ? ` ${bad.length} failed.` : ''));
    if (bad.length) setError(bad.slice(0, 5).join(' | ') + (bad.length > 5 ? ` ...and ${bad.length - 5} more` : ''));
    setShowBulkUpload(false);
    setFileBulkRows([]);
    fetchData();
  };

  const startEdit = (row) => {
    setFormWarning(null);
    resetUlMulti();
    if (activeTable === 'unloading_master') setUlBoxSel(row.box_type ? [row.box_type] : []);
    setEditingRow(row);
    // clone all properties except metadata
    const clone = { ...row };
    if (activeTable === 'customer_branch_mapping') {
      clone.original_customer_name = row.customer_name;
    }
    delete clone.id;
    delete clone.created_at;
    setEditForm(clone);
  };

  // Export current table to Excel
  const handleExportExcel = () => {
    if (rows.length === 0) return;

    try {
      const wb = XLSX.utils.book_new();
      const sheetName = activeTable === 'live_scanned_invoices' ? 'Scanned Invoices' :
                        activeTable === 'pod_register' ? 'POD Register' :
                        activeTable === 'supervisor_branch_mapping' ? 'Supervisor Mapping' :
                        activeTable === 'staff_branch_mapping' ? 'Staff Mapping' :
                        activeTable === 'customer_branch_mapping' ? 'Customer Mapping' :
                        activeTable === 'vehicles' ? 'Vehicle Master' :
                        activeTable === 'holidays' ? 'Holidays' :
                        activeTable === 'vendor_master' ? 'Account Master' : 'All Invoices';
      
      // Filter rows based on search term
      const dataToExport = filteredRows.map(r => {
        const rowCopy = { ...r };
        delete rowCopy.created_at; // remove timestamp if not needed
        return rowCopy;
      });

      const ws = XLSX.utils.json_to_sheet(dataToExport);

      // Style headers
      const headerStyle = {
        fill: { fgColor: { rgb: "0A2540" } }, // Dark Navy Blue
        font: { color: { rgb: "FFFFFF" }, bold: true },
        alignment: { horizontal: "center", vertical: "center" }
      };

      const range = XLSX.utils.decode_range(ws['!ref'] || "A1:A1");
      for (let C = range.s.c; C <= range.e.c; C++) {
        const cellRef = XLSX.utils.encode_cell({ r: 0, c: C });
        const cell = ws[cellRef];
        if (cell) cell.s = headerStyle;
      }

      // EFF 31-10-2026: Excel sheet പേര് 31 അക്ഷരത്തിൽ കൂടരുത്, : \\ / ? * [ ] പാടില്ല — file പേര് മുഴുവൻ പേരിൽ തന്നെ
      XLSX.utils.book_append_sheet(wb, ws, sheetName.replace(/[:\\/?*\[\]]/g, ' ').slice(0, 31));
      XLSX.writeFile(wb, `${sheetName.replace(/\s+/g, '_')}_Export.xlsx`);
      setMessage("Excel downloaded successfully.");
    } catch (err) {
      console.error(err);
      setError("Excel download failed: " + err.message);
    }
  };

  // Filter rows
  const filteredRows = rows.filter(r => {
    const term = searchTerm.toLowerCase();
    if (activeTable === 'asian_unloading_master') {
      const hay = [r.branch, r.customer, r.town, r.box_type, r.rate].map(v => String(v ?? '').toLowerCase()).join(' | ');
      return term.trim().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
    }
    if (activeTable === 'unloading_master') {
      // every word typed must appear in Consignor / Consignee / Rate Logic / Box Type / Rate
      const hay = [r.consignor, r.consignee, r.rate_logic, r.box_type, r.rate].map(v => String(v ?? '').toLowerCase()).join(' | ');
      return term.trim().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
    }
    if (activeTable === 'vendor_master') {
      const hay = [r.vendor_name, r.account_number, r.ifsc_code, r.bank_name, r.type, r.status, r.account_head, r.applicable_branches].map(v => String(v ?? '').toLowerCase()).join(' | ');
      return term.trim().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
    }
    return (
      String(r.invoice_no || '').toLowerCase().includes(term) ||
      String(r.consignee_code || '').toLowerCase().includes(term) ||
      String(r.consignor || '').toLowerCase().includes(term) ||
      String(r.ship_to_party_consignee || '').toLowerCase().includes(term) ||
      String(r.place || '').toLowerCase().includes(term) ||
      String(r.phone_number || '').toLowerCase().includes(term) ||
      String(r.remarks || '').toLowerCase().includes(term) ||
      String(r.supervisor_name || '').toLowerCase().includes(term) ||
      String(r.staff_name || '').toLowerCase().includes(term) ||
      String(r.erp_name || '').toLowerCase().includes(term) ||
      String(r.tally_ledger || '').toLowerCase().includes(term) ||
      String(r.customer_name || '').toLowerCase().includes(term) ||
      String(r.branch || '').toLowerCase().includes(term) ||
      String(r.date || '').toLowerCase().includes(term) ||
      String(r.vehicle_no || '').toLowerCase().includes(term) ||
      String(r.vehicle_type || '').toLowerCase().includes(term) ||
      String(r.driver_name || '').toLowerCase().includes(term) ||
      String(r.description || '').toLowerCase().includes(term) ||
      String(r.box_type || '').toLowerCase().includes(term)
    );
  });

  // Multi-select: select-all applies to the filtered set
  const allSelected = filteredRows.length > 0 && filteredRows.every(r => selectedRows[r.id]);
  const toggleAll = () => {
    if (allSelected) { setSelectedRows({}); }
    else { setSelectedRows(Object.fromEntries(filteredRows.map(r => [r.id, true]))); }
  };

  // Pagination
  const totalPages = Math.ceil(filteredRows.length / itemsPerPage);
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentRows = filteredRows.slice(indexOfFirstItem, indexOfLastItem);

  return (
    <div className="w-full bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-2xl transition duration-500 hover:shadow-primary/5">
      {/* Title Header */}
      <div className="bg-gradient-to-r from-blue-950 via-slate-900 to-indigo-950 px-8 py-6 flex flex-col md:flex-row md:items-center justify-between border-b border-slate-800">
        <div className="space-y-1">
          <div className="flex items-center space-x-2">
            <span className="px-3 py-1 bg-primary/20 text-primary border border-primary/30 rounded-full text-xs font-bold font-mono tracking-wide uppercase">Database Viewer</span>
            <span className="text-slate-500 font-bold">•</span>
            <span className="text-slate-400 text-xs font-semibold">Supabase Tables Manager</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight flex items-center space-x-3">
            <Database className="text-primary animate-pulse" size={28} />
            <span>Database Explorer</span>
          </h1>
        </div>

        <div className="mt-4 md:mt-0 flex space-x-3">
          <button
            onClick={fetchData}
            disabled={loading}
            className="px-4 py-2.5 bg-slate-850 hover:bg-slate-800 border border-slate-750 text-slate-200 font-bold text-xs rounded-xl flex items-center space-x-2 transition"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Reload Data</span>
          </button>

          {(activeTable === 'supervisor_branch_mapping' || activeTable === 'staff_branch_mapping' || activeTable === 'customer_branch_mapping' || activeTable === 'holidays' || activeTable === 'unloading_master' || activeTable === 'vehicles' || activeTable === 'vendor_master') && (
            <div className="flex space-x-2">
              <button
                onClick={() => {
                  if (activeTable === 'supervisor_branch_mapping') {
                    setCreateForm({ supervisor_name: '', branch: '' });
                  } else if (activeTable === 'staff_branch_mapping') {
                    setCreateForm({ staff_name: '', branch: '', staff_type: 'Staff', erp_name: '', tally_ledger: '' });
                  } else if (activeTable === 'customer_branch_mapping') {
                    setCreateForm({ customer_name: '', branch: '' });
                  } else if (activeTable === 'unloading_master') {
                    setCreateForm({ consignor: '', consignee: '', rate_logic: '', box_type: '', rate: '' });
                    resetUlMulti();
                  } else if (activeTable === 'vehicles') {
                    setCreateForm({ vehicle_no: '', branch: '', vehicle_type: '', driver_name: '' });
                  } else if (activeTable === 'vendor_master') {
                    setCreateForm({ vendor_name: '', account_number: '', ifsc_code: '', bank_name: '', type: 'Vendor', status: '', account_head: '', applicable_branches: '' });
                  } else {
                    setCreateForm({ date: '', description: '' });
                  }
                  setFormWarning(null);
                  setCreatingNew(true);
                }}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl flex items-center space-x-2 transition shadow-lg shadow-emerald-950/20 cursor-pointer"
              >
                <span>{activeTable === 'supervisor_branch_mapping' ? '+ Add Supervisor' : activeTable === 'staff_branch_mapping' ? '+ Add Staff' : activeTable === 'customer_branch_mapping' ? '+ Add Customer' : activeTable === 'unloading_master' ? '+ Add Rate' : activeTable === 'vehicles' ? '+ Add Vehicle' : activeTable === 'vendor_master' ? '+ Add Account' : '+ Add Holiday'}</span>
              </button>
              
              {activeTable === 'vehicles' && (
                <button
                  onClick={() => {
                    setBulkData('');
                    setBulkUploading(true);
                  }}
                  className="px-4 py-2.5 bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs rounded-xl flex items-center space-x-2 transition shadow-lg shadow-sky-950/20 cursor-pointer"
                >
                  <Upload size={14} />
                  <span>Bulk Upload</span>
                </button>
              )}
            </div>
          )}

          {rows.length > 0 && (
            <button
              onClick={handleExportExcel}
              className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs rounded-xl flex items-center space-x-2 transition shadow-lg shadow-indigo-950/20"
            >
              <FileSpreadsheet size={14} />
              <span>Export CSV/Excel</span>
            </button>
          )}

          {(activeTable === 'unloading_master' || activeTable === 'supervisor_branch_mapping' || activeTable === 'customer_branch_mapping' || activeTable === 'holidays') && (
            <label className="px-4 py-2.5 bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs rounded-xl flex items-center space-x-2 transition shadow-lg shadow-amber-950/20 cursor-pointer">
              <Download size={14} />
              <span>Bulk Upload</span>
              <input type="file" accept=".xlsx,.xls,.csv" onChange={handleBulkFileUpload} className="hidden" />
            </label>
          )}
        </div>
      </div>

      {/* Table Selector Tabs */}
      <div className="bg-slate-950 border-b border-slate-800 flex overflow-x-auto scrollbar-none px-6">
        {[
          { id: 'live_scanned_invoices', name: 'Scanned Invoices' },
          { id: 'pod_register', name: 'POD Register (Signature/Seals)' },
          { id: 'supervisor_branch_mapping', name: 'Supervisor Mapping' },
          { id: 'staff_branch_mapping', name: 'Staff Mapping' },
          { id: 'customer_branch_mapping', name: 'Customer Mapping' },
          { id: 'vehicles', name: 'Vehicle Master' },
          { id: 'holidays', name: 'Holidays List' },
          { id: 'unloading_master', name: 'Unloading Master' },
          { id: 'ul_consignor_groups', name: 'Consignor Groups' },
          { id: 'asian_unloading_master', name: 'Asian Unloading Master' },
          { id: 'vendor_master', name: 'Account Master' },
          { id: 'all_invoices', name: 'All Invoices (Backup)' }
        ].map(tab => {
          const isActive = activeTable === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTable(tab.id)}
              className={`px-6 py-4 flex items-center space-x-2 border-b-2 text-sm font-bold tracking-wide whitespace-nowrap transition duration-300 cursor-pointer ${
                isActive ? 'border-primary text-primary bg-primary/5' : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900/40'
              }`}
            >
              <Table size={15} />
              <span>{tab.name}</span>
            </button>
          );
        })}
      </div>

      {/* Messages */}
      <div className="px-8 pt-6">
        {error && (
          <div className="p-4 bg-red-950/40 border border-red-800 text-red-400 rounded-2xl flex items-center space-x-3">
            <AlertTriangle className="text-red-500 shrink-0" />
            <div className="text-sm font-semibold">{error}</div>
          </div>
        )}
        {message && (
          <div className="p-4 bg-slate-800/60 border border-slate-700 text-slate-350 rounded-2xl flex items-center space-x-3">
            <Check className="text-primary shrink-0" size={18} />
            <div className="text-sm font-semibold">{message}</div>
          </div>
        )}
      </div>

      {/* Bulk Upload Preview Modal */}
      {showBulkUpload && fileBulkRows.length > 0 && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-3xl shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex justify-between items-center">
              <h3 className="text-base font-bold text-white">Bulk Upload Preview — {fileBulkRows.length} rows</h3>
              <button onClick={() => { setShowBulkUpload(false); setFileBulkRows([]); }} className="text-slate-400 hover:text-white p-1 rounded-lg"><X size={18} /></button>
            </div>
            <div className="p-6 max-h-[60vh] overflow-auto">
              <table className="w-full text-left border-collapse text-xs whitespace-nowrap">
                <thead>
                  <tr className="bg-slate-800 text-slate-400 font-bold">
                    {Object.keys(fileBulkRows[0]).map(k => <th key={k} className="p-2">{k}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-slate-300">
                  {fileBulkRows.slice(0, 50).map((r, i) => (
                    <tr key={i}>
                      {Object.values(r).map((v, j) => <td key={j} className="p-2">{String(v)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
              {fileBulkRows.length > 50 && <div className="text-slate-500 text-xs mt-2">...and {fileBulkRows.length - 50} more rows</div>}
            </div>
            <div className="px-6 py-4 border-t border-slate-800 flex justify-end space-x-3">
              <button onClick={() => { setShowBulkUpload(false); setFileBulkRows([]); }} className="px-4 py-2 bg-slate-800 hover:bg-slate-750 text-slate-350 font-bold text-xs rounded-xl">Cancel</button>
              <button onClick={handleBulkUploadSubmit} disabled={fileBulkBusy} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl flex items-center space-x-1.5">
                {fileBulkBusy ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
                <span>{fileBulkBusy ? 'Uploading...' : `Upload ${fileBulkRows.length} Rows`}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="p-8 space-y-6">
        {/* Multi-select toolbar */}
        {selectedIds.length > 0 && (
          <div className="flex items-center space-x-4 p-3 bg-primary/10 border border-primary/30 rounded-xl">
            <span className="text-sm font-bold text-white">{selectedIds.length} selected</span>
            <button onClick={handleDeleteSelected} disabled={loading} className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-lg flex items-center space-x-1.5 transition">
              <Trash2 size={13} />
              <span>Delete Selected</span>
            </button>
            <button onClick={() => setSelectedRows({})} className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white font-bold text-xs rounded-lg transition">Clear</button>
          </div>
        )}

        {/* Search */}
        <div className="relative max-w-md">
          <Search className="absolute left-3.5 top-3.5 text-slate-500" size={18} />
          <input
            type="text"
            placeholder={activeTable === 'asian_unloading_master' ? "Search branch, customer, town or box type..." : activeTable === 'unloading_master' ? "Search consignor, consignee, rate logic or box type (e.g. asian kochi)..." : activeTable === 'vendor_master' ? "Search vendor name, account no, IFSC, bank..." : "Search by invoice no, consignee, code, or place..."}
            value={searchTerm}
            onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
            className="w-full bg-slate-950 text-white pl-10 pr-10 py-3.5 rounded-xl border border-slate-800 focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none transition text-sm"
          />
          {searchTerm && (
            <button type="button" onClick={() => { setSearchTerm(''); setCurrentPage(1); }} className="absolute right-3 top-3.5 text-slate-500 hover:text-white cursor-pointer" title="Clear search">
              <X size={16} />
            </button>
          )}
          {activeTable === 'unloading_master' && (
            <div className="mt-2 text-[11px] text-slate-500 font-semibold">
              {filteredRows.length} of {rows.length} rates{searchTerm ? ' match your search' : ''} — click the pencil icon on a row to edit it.
              {rows.length > 0 && (() => {
                const dates = rows.map(r => r.updated_at || r.created_at).filter(Boolean);
                if (!dates.length) return null;
                const latest = new Date(Math.max(...dates.map(d => new Date(d).getTime())));
                return <span className="ml-2 text-emerald-400"> · Last updated: {latest.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} {latest.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>;
              })()}
            </div>
          )}
        </div>

        {/* Database Grid */}
        {loading && rows.length === 0 ? (
          <div className="py-20 flex justify-center items-center">
            <RefreshCw className="animate-spin text-primary" size={32} />
          </div>
        ) : activeTable === 'ul_consignor_groups' ? (
          <ConsignorGroups />
        ) : activeTable === 'asian_unloading_master' ? (
          <AsianUnloadingTab rows={filteredRows} allRows={rows} reload={fetchData} setMessage={setMessage} setError={setError} />
        ) : filteredRows.length === 0 ? (
          <div className="py-20 text-center text-slate-500 font-bold border border-slate-800 rounded-2xl">
            No database records found matching criteria.
          </div>
        ) : (
          <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950/40">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs whitespace-nowrap">
                <thead>
                  <tr className="bg-slate-900 border-b border-slate-800 text-slate-400 font-bold">
                    <th className="p-3.5 text-center">
                      <input type="checkbox" checked={allSelected} onChange={toggleAll} className="w-4 h-4 cursor-pointer accent-indigo-500" />
                    </th>
                    <th className="p-3.5">ID</th>
                    {activeTable === 'supervisor_branch_mapping' || activeTable === 'staff_branch_mapping' || activeTable === 'customer_branch_mapping' || activeTable === 'vehicles' ? (
                      <>
                        {(activeTable === 'supervisor_branch_mapping' || activeTable === 'staff_branch_mapping') && <th className="p-3.5">Created At</th>}
                        <th className="p-3.5">{activeTable === 'staff_branch_mapping' ? 'Created By (Staff Name — aadhocc-ലെ പോലെ)' : activeTable === 'supervisor_branch_mapping' ? 'Supervisor Name' : activeTable === 'vehicles' ? 'Vehicle No' : 'Customer Name'}</th>
                        <th className="p-3.5">Branch Name</th>
                        {activeTable === 'staff_branch_mapping' && <><th className="p-3.5">Type</th><th className="p-3.5">ERP Name</th><th className="p-3.5">Tally Ledger</th></>}
                        {activeTable === 'vehicles' && <th className="p-3.5">Vehicle Type</th>}
                        {activeTable === 'vehicles' && <th className="p-3.5">Driver Name</th>}
                      </>
                    ) : activeTable === 'holidays' ? (
                      <>
                        <th className="p-3.5">Created At</th>
                        <th className="p-3.5">Date</th>
                        <th className="p-3.5">Description</th>
                      </>
                    ) : activeTable === 'unloading_master' ? (
                      <>
                        <th className="p-3.5">Consignor</th>
                        <th className="p-3.5">Consignee</th>
                        <th className="p-3.5">Rate Logic</th>
                        <th className="p-3.5">Box Type</th>
                        <th className="p-3.5 text-right">Rate</th>
                        <th className="p-3.5">Updated</th>
                      </>
                    ) : activeTable === 'vendor_master' ? (
                      <>
                        <th className="p-3.5">Vendor Name</th>
                        <th className="p-3.5">Account Number</th>
                        <th className="p-3.5">IFSC Code</th>
                        <th className="p-3.5">Bank Name</th>
                        <th className="p-3.5">Type</th>
                        <th className="p-3.5">Status</th>
                        <th className="p-3.5">Account Head</th>
                        <th className="p-3.5">Branches</th>
                      </>
                    ) : (
                      <>
                        <th className="p-3.5">Uploaded Date</th>
                        <th className="p-3.5">Doc Date</th>
                        <th className="p-3.5">Invoice No</th>
                        <th className="p-3.5">Consignor</th>
                        <th className="p-3.5">Consignee Name</th>
                        {activeTable === 'pod_register' ? (
                          <>
                            <th className="p-3.5 text-center">Seal OK</th>
                            <th className="p-3.5 text-center">Sign OK</th>
                            <th className="p-3.5 text-center">Date OK</th>
                            <th className="p-3.5 text-center">Seal Matched</th>
                          </>
                        ) : (
                          <>
                            <th className="p-3.5">Place</th>
                            <th className="p-3.5">GSTIN</th>
                            <th className="p-3.5">Address</th>
                          </>
                        )}
                        <th className="p-3.5">Remarks</th>
                      </>
                    )}
                    <th className="p-3.5 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-slate-300">
                  {currentRows.map(row => (
                    <tr key={row.id} className={`hover:bg-slate-900/50 transition ${selectedRows[row.id] ? 'bg-indigo-950/40' : ''}`}>
                      <td className="p-3.5 text-center">
                        <input type="checkbox" checked={!!selectedRows[row.id]} onChange={e => setSelectedRows(s => ({ ...s, [row.id]: e.target.checked }))} className="w-4 h-4 cursor-pointer accent-indigo-500" />
                      </td>
                      <td className="p-3.5 font-mono text-slate-500">#{row.id}</td>
                      
                      {activeTable === 'supervisor_branch_mapping' || activeTable === 'staff_branch_mapping' || activeTable === 'customer_branch_mapping' || activeTable === 'vehicles' ? (
                        <>
                          {(activeTable === 'supervisor_branch_mapping' || activeTable === 'staff_branch_mapping') && <td className="p-3.5 font-mono">{row.created_at ? new Date(row.created_at).toLocaleString() : '-'}</td>}
                          <td className="p-3.5 font-semibold text-white">{activeTable === 'staff_branch_mapping' ? row.staff_name : activeTable === 'supervisor_branch_mapping' ? row.supervisor_name : activeTable === 'vehicles' ? row.vehicle_no : row.customer_name}</td>
                          <td className="p-3.5 font-semibold text-primary">{row.branch}</td>
                          {activeTable === 'staff_branch_mapping' && (() => {
                            const nn = s => String(s || '').trim().toUpperCase().replace(/\s+/g, ' ')
                            const clash = row.erp_name && rows.some(o => o.id !== row.id && nn(o.erp_name) === nn(row.erp_name) && nn(o.tally_ledger) !== nn(row.tally_ledger))
                            return <>
                              <td className="p-3.5 text-slate-300">{row.staff_type || 'Staff'}</td>
                              <td className="p-3.5 font-semibold text-emerald-300">{row.erp_name || '-'}</td>
                              <td className="p-3.5 text-amber-200" title={clash ? 'ഇതേ ERP Name-ന് മറ്റൊരു Tally Ledger ഉണ്ട് — ഒന്നാക്കുക' : ''}>{row.tally_ledger || '-'}{clash ? ' ⚠' : ''}</td>
                            </>
                          })()}
                          {activeTable === 'vehicles' && <td className="p-3.5 font-semibold text-slate-300">{row.vehicle_type}</td>}
                          {activeTable === 'vehicles' && <td className="p-3.5 font-semibold text-emerald-300">{row.driver_name || '-'}</td>}
                        </>
                      ) : activeTable === 'holidays' ? (
                        <>
                          <td className="p-3.5 font-mono">{row.created_at ? new Date(row.created_at).toLocaleString() : '-'}</td>
                          <td className="p-3.5 font-semibold text-white font-mono">{row.date}</td>
                          <td className="p-3.5 text-primary font-semibold">{row.description || '-'}</td>
                        </>
                      ) : activeTable === 'unloading_master' ? (
                        <>
                          <td className="p-3.5 font-semibold text-white">{row.consignor || '-'}</td>
                          <td className="p-3.5 text-white">{row.consignee || '-'}</td>
                          <td className="p-3.5 text-slate-400 font-semibold">{row.rate_logic || '-'}</td>
                          <td className="p-3.5 text-primary font-bold">{row.box_type || '-'}</td>
                          <td className="p-3.5 font-mono font-bold text-right text-emerald-400">₹{row.rate || '0'}</td>
                          <td className="p-3.5 font-mono text-slate-500 text-sm">{row.updated_at ? new Date(row.updated_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : row.created_at ? new Date(row.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '-'}</td>
                        </>
                      ) : activeTable === 'vendor_master' ? (
                        <>
                          <td className="p-3.5 font-semibold text-white">{row.vendor_name || '-'}</td>
                          <td className="p-3.5 font-mono text-emerald-300">{row.account_number || '-'}</td>
                          <td className="p-3.5 font-mono text-slate-300">{row.ifsc_code || '-'}</td>
                          <td className="p-3.5 text-primary font-semibold">{row.bank_name || '-'}</td>
                          <td className="p-3.5 text-slate-300">{row.type || '-'}</td>
                          <td className="p-3.5"><span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${row.status === 'Active' ? 'bg-emerald-950 text-emerald-400' : 'bg-amber-950 text-amber-400'}`}>{row.status || '-'}</span></td>
                          <td className="p-3.5 text-slate-400">{row.account_head || '-'}</td>
                          <td className="p-3.5 text-slate-400">{row.applicable_branches || '-'}</td>
                        </>
                      ) : (
                        <>
                          <td className="p-3.5 font-mono">{row.uploaded_date} {row.uploaded_time}</td>
                          <td className="p-3.5 font-mono">{row.date}</td>
                          <td className="p-3.5 font-semibold text-white font-mono">{row.invoice_no}</td>
                          <td className="p-3.5">{row.consignor}</td>
                          <td className="p-3.5 font-semibold">{row.ship_to_party_consignee}</td>
                          
                          {activeTable === 'pod_register' ? (
                            <>
                              <td className="p-3.5 text-center font-bold">{row.seal_ok || '-'}</td>
                              <td className="p-3.5 text-center font-bold">{row.sign_ok || '-'}</td>
                              <td className="p-3.5 text-center font-bold">{row.date_ok || '-'}</td>
                              <td className="p-3.5 text-center font-bold">{row.consignee_seal_matched || '-'}</td>
                            </>
                          ) : (
                            <>
                              <td className="p-3.5">{row.place || '-'}</td>
                              <td className="p-3.5 font-mono">{row.ship_to_party_consignee_gstin || '-'}</td>
                              <td className="p-3.5 max-w-[200px] truncate" title={row.address}>{row.address || '-'}</td>
                            </>
                          )}

                          <td className="p-3.5 max-w-[150px] truncate" title={row.remarks}>{row.remarks || '-'}</td>
                        </>
                      )}
                      
                      <td className="p-3.5 text-center">
                        <div className="flex justify-center space-x-2">
                          <button
                            onClick={() => startEdit(row)}
                            className="p-1.5 text-slate-400 hover:text-primary hover:bg-primary/10 rounded-lg transition cursor-pointer"
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            onClick={() => handleDelete(activeTable === 'customer_branch_mapping' ? row.customer_name : row.id)}
                            className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-500/10 rounded-lg transition cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination footer */}
            {totalPages > 1 && (
              <div className="px-6 py-4 flex items-center justify-between border-t border-slate-800 bg-slate-900/40">
                <span className="text-xs text-slate-500 font-semibold">
                  Showing {indexOfFirstItem + 1} - {Math.min(indexOfLastItem, filteredRows.length)} of {filteredRows.length} entries
                </span>
                <div className="flex space-x-2">
                  <button
                    onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                    disabled={currentPage === 1}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700 rounded-lg text-xs font-bold transition disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <span className="px-3 py-1.5 text-xs font-mono font-bold text-slate-400 self-center">Page {currentPage} of {totalPages}</span>
                  <button
                    onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                    disabled={currentPage === totalPages}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700 rounded-lg text-xs font-bold transition disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Row Edit Modal */}
      {editingRow && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden animate-fadeIn">
            <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex justify-between items-center">
              <h3 className="text-base font-bold text-white">Edit Record #{editingRow.id}</h3>
              <button onClick={() => setEditingRow(null)} className="text-slate-400 hover:text-white p-1 rounded-lg">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleUpdate} className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              {activeTable === 'unloading_master' && (() => {
                const liveDup = (!formWarning && normKey(editForm.consignor) && normKey(editForm.consignee) && normKey(editForm.rate_logic) && normKey(editForm.box_type)) ? findUnloadingDuplicate(editForm, editingRow.id) : null;
                const w = formWarning || (liveDup ? { text: `Already exists: this Consignor → Consignee → Rate Logic → Box Type has Rate ₹${liveDup.rate}. Save is blocked — edit the existing entry instead.`, duplicateRow: liveDup } : null);
                if (!w) return null;
                return (
                  <div className="p-3 bg-amber-950/50 border border-amber-700 text-amber-300 rounded-xl text-xs font-semibold space-y-2">
                    <div className="flex items-start space-x-2">
                      <AlertTriangle size={16} className="text-amber-400 shrink-0 mt-0.5" />
                      <span>{w.text}</span>
                    </div>
                    {w.duplicateRow && (
                      <div className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2">
                        <span className="text-slate-300">{w.duplicateRow.consignor} → {w.duplicateRow.consignee} → {w.duplicateRow.rate_logic} → {w.duplicateRow.box_type} : <b className="text-emerald-400">₹{w.duplicateRow.rate}</b></span>
                        <button type="button" onClick={() => openEditFromDuplicate(w.duplicateRow)} className="ml-3 px-3 py-1 bg-primary text-slate-950 font-black rounded-lg cursor-pointer whitespace-nowrap">Edit Existing</button>
                      </div>
                    )}
                  </div>
                );
              })()}
              {activeTable === 'supervisor_branch_mapping' || activeTable === 'staff_branch_mapping' || activeTable === 'customer_branch_mapping' || activeTable === 'vehicles' ? (
                <>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">
                      {activeTable === 'staff_branch_mapping' ? 'Created By (Staff Name — aadhocc-ലെ പോലെ)' : activeTable === 'supervisor_branch_mapping' ? 'Supervisor Name' : activeTable === 'vehicles' ? 'Vehicle No' : 'Customer Name'}
                    </label>
                    <input
                      type="text"
                      value={activeTable === 'staff_branch_mapping' ? (editForm.staff_name || '') : activeTable === 'supervisor_branch_mapping' ? (editForm.supervisor_name || '') : activeTable === 'vehicles' ? (editForm.vehicle_no || '') : (editForm.customer_name || '')}
                      onChange={e => {
                        if (activeTable === 'staff_branch_mapping') {
                          setEditForm({ ...editForm, staff_name: e.target.value })
                        } else if (activeTable === 'supervisor_branch_mapping') {
                          setEditForm({ ...editForm, supervisor_name: e.target.value })
                        } else if (activeTable === 'vehicles') {
                          setEditForm({ ...editForm, vehicle_no: e.target.value })
                        } else {
                          setEditForm({ ...editForm, customer_name: e.target.value })
                        }
                      }}
                      disabled={activeTable === 'customer_branch_mapping'}
                      className={`w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none ${activeTable === 'customer_branch_mapping' ? 'opacity-50 cursor-not-allowed' : ''}`}
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Branch Name</label>
                    <input
                      type="text"
                      value={editForm.branch || ''}
                      onChange={e => setEditForm({ ...editForm, branch: e.target.value })}
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                      required
                    />
                  </div>
                  {activeTable === 'staff_branch_mapping' && (
                  <>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Type</label>
                    <select value={editForm.staff_type || 'Staff'} onChange={e => setEditForm({ ...editForm, staff_type: e.target.value })} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none">
                      <option value="Staff">Staff</option>
                      <option value="Driver">Driver</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">ERP Name (ഒരാൾക്ക് ഒരേ പേര് — aadhocc-ൽ പല spelling ഉണ്ടെങ്കിലും)</label>
                    <input type="text" value={editForm.erp_name || ''} onChange={e => setEditForm({ ...editForm, erp_name: e.target.value })} placeholder="e.g. VISHNU U" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Tally Ledger Name (Tally-യിലെ പോലെ കൃത്യമായി)</label>
                    <input type="text" value={editForm.tally_ledger || ''} onChange={e => setEditForm({ ...editForm, tally_ledger: e.target.value })} placeholder="e.g. Vishnu U (Driver)" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  </>
                  )}
                  {activeTable === 'vehicles' && (
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Vehicle Type</label>
                    <input
                      type="text"
                      value={editForm.vehicle_type || ''}
                      onChange={e => setEditForm({ ...editForm, vehicle_type: e.target.value })}
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                      required
                    />
                  </div>
                  )}
                  {activeTable === 'vehicles' && (
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Driver Name (own vehicle regular driver)</label>
                    <input
                      type="text"
                      value={editForm.driver_name || ''}
                      onChange={e => setEditForm({ ...editForm, driver_name: e.target.value })}
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                    />
                  </div>
                  )}
                </>
              ) : activeTable === 'holidays' ? (
                <>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Date</label>
                    <input
                      type="date"
                      value={editForm.date ? editForm.date.split('T')[0] : ''}
                      onChange={e => setEditForm({ ...editForm, date: e.target.value })}
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Description</label>
                    <input
                      type="text"
                      value={editForm.description || ''}
                      onChange={e => setEditForm({ ...editForm, description: e.target.value })}
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                    />
                  </div>
                </>
              ) : activeTable === 'unloading_master' ? (
                <>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Consignor</label>
                    <input type="text" value={editForm.consignor || ''} onChange={e => { setFormWarning(null); setEditForm({...editForm, consignor: e.target.value}); }} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Consignee</label>
                    <input type="text" value={editForm.consignee || ''} onChange={e => { setFormWarning(null); setEditForm({...editForm, consignee: e.target.value}); }} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Rate Logic</label>
                      <select value={editForm.rate_logic || ''} onChange={e => { setFormWarning(null); setEditForm({...editForm, rate_logic: e.target.value}); }} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none">
                        <option value="">-- Select --</option>
                        <option value="Item/ Box Type">Item/ Box Type</option>
                        <option value="Weight">Weight</option>
                        <option value="Ton Slab">Ton Slab (₹ / ടൺ സ്ലാബ് — 1–1000 kg = 1 ടൺ)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Box Type <span className="text-primary normal-case">— ഇതേ rate വേണ്ട മറ്റ് box types-ഉം tick ചെയ്യാം</span></label>
                      {renderBoxTypeMultiPanel(editForm, 'edit')}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Rate (₹)</label>
                    <input type="number" step="0.01" value={editForm.rate || ''} onChange={e => { setFormWarning(null); setEditForm({...editForm, rate: e.target.value}); }} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  {renderUlMultiPanel(editForm, 'edit')}
                </>
              ) : activeTable === 'vendor_master' ? (
                <>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Vendor Name</label>
                    <input type="text" value={editForm.vendor_name || ''} onChange={e => setEditForm({...editForm, vendor_name: e.target.value})} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" required />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Account Number</label>
                      <input type="text" value={editForm.account_number || ''} onChange={e => setEditForm({...editForm, account_number: e.target.value})} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" required />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">IFSC Code</label>
                      <input type="text" value={editForm.ifsc_code || ''} onChange={e => setEditForm({...editForm, ifsc_code: e.target.value.toUpperCase()})} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" required />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Bank Name</label>
                    <input type="text" value={editForm.bank_name || ''} onChange={e => setEditForm({...editForm, bank_name: e.target.value})} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" required />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Type</label>
                      <select value={editForm.type || ''} onChange={e => setEditForm({...editForm, type: e.target.value})} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none">
                        <option value="">-- Select --</option>
                        <option value="Vendor">Vendor</option>
                        <option value="Staff">Staff</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Status</label>
                      <select value={editForm.status || ''} onChange={e => setEditForm({...editForm, status: e.target.value})} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none">
                        <option value="">-- Select --</option>
                        <option value="Active">Active</option>
                        <option value="New - Verify">New - Verify</option>
                        <option value="Inactive">Inactive</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Account Head</label>
                    <input type="text" value={editForm.account_head || ''} onChange={e => setEditForm({...editForm, account_head: e.target.value})} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Applicable Branches</label>
                    <input type="text" value={editForm.applicable_branches || ''} onChange={e => setEditForm({...editForm, applicable_branches: e.target.value})} placeholder="e.g. HO, TRIVANDRUM, KOCHI" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Doc Date</label>
                      <input
                        type="text"
                        value={editForm.date || ''}
                        onChange={e => setEditForm({ ...editForm, date: e.target.value })}
                        className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Invoice No</label>
                      <input
                        type="text"
                        value={editForm.invoice_no || ''}
                        onChange={e => setEditForm({ ...editForm, invoice_no: e.target.value })}
                        className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Consignor</label>
                    <input
                      type="text"
                      value={editForm.consignor || ''}
                      onChange={e => setEditForm({ ...editForm, consignor: e.target.value })}
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Consignee Name</label>
                    <input
                      type="text"
                      value={editForm.ship_to_party_consignee || ''}
                      onChange={e => setEditForm({ ...editForm, ship_to_party_consignee: e.target.value })}
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                    />
                  </div>

                  {activeTable === 'pod_register' ? (
                    <div className="grid grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[9px] uppercase font-bold text-slate-500 tracking-wider mb-1">Seal OK</label>
                        <input
                          type="text"
                          value={editForm.seal_ok || ''}
                          onChange={e => setEditForm({ ...editForm, seal_ok: e.target.value })}
                          className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-2 py-2 text-center text-xs focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] uppercase font-bold text-slate-500 tracking-wider mb-1">Sign OK</label>
                        <input
                          type="text"
                          value={editForm.sign_ok || ''}
                          onChange={e => setEditForm({ ...editForm, sign_ok: e.target.value })}
                          className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-2 py-2 text-center text-xs focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] uppercase font-bold text-slate-500 tracking-wider mb-1">Date OK</label>
                        <input
                          type="text"
                          value={editForm.date_ok || ''}
                          onChange={e => setEditForm({ ...editForm, date_ok: e.target.value })}
                          className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-2 py-2 text-center text-xs focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] uppercase font-bold text-slate-500 tracking-wider mb-1">Seal Match</label>
                        <input
                          type="text"
                          value={editForm.consignee_seal_matched || ''}
                          onChange={e => setEditForm({ ...editForm, consignee_seal_matched: e.target.value })}
                          className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-2 py-2 text-center text-xs focus:border-primary outline-none"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Place</label>
                        <input
                          type="text"
                          value={editForm.place || ''}
                          onChange={e => setEditForm({ ...editForm, place: e.target.value })}
                          className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">GSTIN</label>
                        <input
                          type="text"
                          value={editForm.ship_to_party_consignee_gstin || ''}
                          onChange={e => setEditForm({ ...editForm, ship_to_party_consignee_gstin: e.target.value })}
                          className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {activeTable !== 'pod_register' && (
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Address</label>
                      <textarea
                        rows="3"
                        value={editForm.address || ''}
                        onChange={e => setEditForm({ ...editForm, address: e.target.value })}
                        className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Remarks</label>
                    <input
                      type="text"
                      value={editForm.remarks || ''}
                      onChange={e => setEditForm({ ...editForm, remarks: e.target.value })}
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                    />
                  </div>
                </>
              )}

              <div className="pt-4 border-t border-slate-800 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-750 text-slate-350 font-bold text-xs rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 bg-primary text-slate-950 font-black text-xs rounded-xl flex items-center space-x-1.5"
                >
                  <Save size={14} />
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Create Modal */}
      {creatingNew && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden animate-fadeIn">
            <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex justify-between items-center">
              <h3 className="text-base font-bold text-white">Add New Record</h3>
              <button onClick={() => setCreatingNew(false)} className="text-slate-400 hover:text-white p-1 rounded-lg">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreate} className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              {activeTable === 'unloading_master' && (() => {
                const liveDup = (!formWarning && normKey(createForm.consignor) && normKey(createForm.consignee) && normKey(createForm.rate_logic) && normKey(createForm.box_type)) ? findUnloadingDuplicate(createForm, null) : null;
                const w = formWarning || (liveDup ? { text: `Already exists: this Consignor → Consignee → Rate Logic → Box Type has Rate ₹${liveDup.rate}. Save is blocked — edit the existing entry instead.`, duplicateRow: liveDup } : null);
                if (!w) return null;
                return (
                  <div className="p-3 bg-amber-950/50 border border-amber-700 text-amber-300 rounded-xl text-xs font-semibold space-y-2">
                    <div className="flex items-start space-x-2">
                      <AlertTriangle size={16} className="text-amber-400 shrink-0 mt-0.5" />
                      <span>{w.text}</span>
                    </div>
                    {w.duplicateRow && (
                      <div className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2">
                        <span className="text-slate-300">{w.duplicateRow.consignor} → {w.duplicateRow.consignee} → {w.duplicateRow.rate_logic} → {w.duplicateRow.box_type} : <b className="text-emerald-400">₹{w.duplicateRow.rate}</b></span>
                        <button type="button" onClick={() => openEditFromDuplicate(w.duplicateRow)} className="ml-3 px-3 py-1 bg-primary text-slate-950 font-black rounded-lg cursor-pointer whitespace-nowrap">Edit Existing</button>
                      </div>
                    )}
                  </div>
                );
              })()}
              {activeTable === 'supervisor_branch_mapping' || activeTable === 'staff_branch_mapping' || activeTable === 'customer_branch_mapping' || activeTable === 'vehicles' ? (
                <>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">
                      {activeTable === 'staff_branch_mapping' ? 'Created By (Staff Name — aadhocc-ലെ പോലെ)' : activeTable === 'supervisor_branch_mapping' ? 'Supervisor Name' : activeTable === 'vehicles' ? 'Vehicle No' : 'Customer Name'}
                    </label>
                    <input
                      type="text"
                      value={activeTable === 'staff_branch_mapping' ? (createForm.staff_name || '') : activeTable === 'supervisor_branch_mapping' ? (createForm.supervisor_name || '') : activeTable === 'vehicles' ? (createForm.vehicle_no || '') : (createForm.customer_name || '')}
                      onChange={e => {
                        if (activeTable === 'staff_branch_mapping') {
                          setCreateForm({ ...createForm, staff_name: e.target.value })
                        } else if (activeTable === 'supervisor_branch_mapping') {
                          setCreateForm({ ...createForm, supervisor_name: e.target.value })
                        } else if (activeTable === 'vehicles') {
                          setCreateForm({ ...createForm, vehicle_no: e.target.value })
                        } else {
                          setCreateForm({ ...createForm, customer_name: e.target.value })
                        }
                      }}
                      placeholder={activeTable === 'staff_branch_mapping' ? "e.g. DILIP SARKAR" : activeTable === 'supervisor_branch_mapping' ? "e.g. BIPIN" : activeTable === 'vehicles' ? "e.g. KL41T0343" : "e.g. GEM PAINTS"}
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Branch Name</label>
                    <input
                      type="text"
                      value={createForm.branch || ''}
                      onChange={e => setCreateForm({ ...createForm, branch: e.target.value })}
                      placeholder="e.g. TRIVANDRUM"
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                      required
                    />
                  </div>
                  {activeTable === 'staff_branch_mapping' && (
                  <>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Type</label>
                    <select value={createForm.staff_type || 'Staff'} onChange={e => setCreateForm({ ...createForm, staff_type: e.target.value })} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none">
                      <option value="Staff">Staff</option>
                      <option value="Driver">Driver</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">ERP Name (ഒരാൾക്ക് ഒരേ പേര് — aadhocc-ൽ പല spelling ഉണ്ടെങ്കിലും)</label>
                    <input type="text" value={createForm.erp_name || ''} onChange={e => setCreateForm({ ...createForm, erp_name: e.target.value })} placeholder="e.g. VISHNU U" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Tally Ledger Name (Tally-യിലെ പോലെ കൃത്യമായി)</label>
                    <input type="text" value={createForm.tally_ledger || ''} onChange={e => setCreateForm({ ...createForm, tally_ledger: e.target.value })} placeholder="e.g. Vishnu U (Driver)" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  </>
                  )}
                  {activeTable === 'vehicles' && (
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Vehicle Type</label>
                    <input
                      type="text"
                      value={createForm.vehicle_type || ''}
                      onChange={e => setCreateForm({ ...createForm, vehicle_type: e.target.value })}
                      placeholder="e.g. BOLERO 1.7 TON - 4 WHEEL"
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                      required
                    />
                  </div>
                  )}
                  {activeTable === 'vehicles' && (
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Driver Name (optional)</label>
                    <input
                      type="text"
                      value={createForm.driver_name || ''}
                      onChange={e => setCreateForm({ ...createForm, driver_name: e.target.value })}
                      placeholder="e.g. RAJESH"
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                    />
                  </div>
                  )}
                </>
              ) : activeTable === 'holidays' ? (
                <>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Date</label>
                    <input
                      type="date"
                      value={createForm.date || ''}
                      onChange={e => setCreateForm({ ...createForm, date: e.target.value })}
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Description</label>
                    <input
                      type="text"
                      value={createForm.description || ''}
                      onChange={e => setCreateForm({ ...createForm, description: e.target.value })}
                      placeholder="e.g. Independence Day"
                      className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none"
                    />
                  </div>
                </>
              ) : activeTable === 'unloading_master' ? (
                <>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Consignor</label>
                    <input type="text" value={createForm.consignor || ''} onChange={e => { setFormWarning(null); setCreateForm({...createForm, consignor: e.target.value}); }} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Consignee</label>
                    <input type="text" value={createForm.consignee || ''} onChange={e => { setFormWarning(null); setCreateForm({...createForm, consignee: e.target.value}); }} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Rate Logic</label>
                      <select value={createForm.rate_logic || ''} onChange={e => { setFormWarning(null); setCreateForm({...createForm, rate_logic: e.target.value}); }} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none">
                        <option value="">-- Select --</option>
                        <option value="Item/ Box Type">Item/ Box Type</option>
                        <option value="Weight">Weight</option>
                        <option value="Ton Slab">Ton Slab (₹ / ടൺ സ്ലാബ് — 1–1000 kg = 1 ടൺ)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Box Type <span className="text-primary normal-case">— ഒന്നിലധികം tick ചെയ്യാം</span></label>
                      {renderBoxTypeMultiPanel(createForm)}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Rate (₹)</label>
                    <input type="number" step="0.01" value={createForm.rate || ''} onChange={e => { setFormWarning(null); setCreateForm({...createForm, rate: e.target.value}); }} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  {renderUlMultiPanel(createForm, 'add')}
                </>
              ) : activeTable === 'vendor_master' ? (
                <>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Vendor Name</label>
                    <input type="text" value={createForm.vendor_name || ''} onChange={e => setCreateForm({...createForm, vendor_name: e.target.value})} placeholder="e.g. SERENA CHACKO" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" required />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Account Number</label>
                      <input type="text" value={createForm.account_number || ''} onChange={e => setCreateForm({...createForm, account_number: e.target.value})} placeholder="e.g. 20310100109775" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" required />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">IFSC Code</label>
                      <input type="text" value={createForm.ifsc_code || ''} onChange={e => setCreateForm({...createForm, ifsc_code: e.target.value.toUpperCase()})} placeholder="e.g. FDRL000203" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" required />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Bank Name</label>
                    <input type="text" value={createForm.bank_name || ''} onChange={e => setCreateForm({...createForm, bank_name: e.target.value})} placeholder="e.g. FEDERAL BANK" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" required />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Type</label>
                      <select value={createForm.type || ''} onChange={e => setCreateForm({...createForm, type: e.target.value})} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none">
                        <option value="">-- Select --</option>
                        <option value="Vendor">Vendor</option>
                        <option value="Staff">Staff</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Status</label>
                      <select value={createForm.status || ''} onChange={e => setCreateForm({...createForm, status: e.target.value})} className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none">
                        <option value="">-- Select --</option>
                        <option value="Active">Active</option>
                        <option value="New - Verify">New - Verify</option>
                        <option value="Inactive">Inactive</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Account Head</label>
                    <input type="text" value={createForm.account_head || ''} onChange={e => setCreateForm({...createForm, account_head: e.target.value})} placeholder="e.g. Staff Welfare/Business Promotion" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-1">Applicable Branches</label>
                    <input type="text" value={createForm.applicable_branches || ''} onChange={e => setCreateForm({...createForm, applicable_branches: e.target.value})} placeholder="e.g. HO, TRIVANDRUM, KOCHI" className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" />
                  </div>
                </>
              ) : (
                <div className="text-slate-400 text-xs">
                  Create is only supported for mapping tables and Holidays.
                </div>
              )}

              <div className="pt-4 border-t border-slate-800 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setCreatingNew(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-750 text-slate-350 font-bold text-xs rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 bg-primary text-slate-950 font-black text-xs rounded-xl flex items-center space-x-1.5"
                >
                  <Save size={14} />
                  <span>Create Record</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Bulk Upload Modal */}
      {bulkUploading && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden animate-fadeIn">
            <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex justify-between items-center">
              <h3 className="text-base font-bold text-white flex items-center space-x-2"><Upload size={18} className="text-sky-400" /><span>Bulk Upload / Paste Data</span></h3>
              <button onClick={() => setBulkUploading(false)} className="text-slate-400 hover:text-white p-1 rounded-lg">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleBulkUpload} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-400 mb-2">
                  Paste data from Excel (Copy from Excel and Paste here). 
                  <br/><span className="text-sky-400">Format: Vehicle No | Branch | Vehicle Type | Driver Name (optional)</span>
                </label>
                <textarea
                  rows="10"
                  value={bulkData}
                  onChange={e => setBulkData(e.target.value)}
                  placeholder={"KL41T0343\tTRIVANDRUM\tBOLERO 1.7 TON - 4 WHEEL\nKL41T0344\tERNAKULAM\tTATA ACE"}
                  className="w-full bg-slate-950 text-white border border-slate-800 rounded-xl px-4 py-3 text-sm focus:border-sky-500 outline-none font-mono whitespace-pre"
                  required
                />
              </div>

              <div className="pt-4 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setBulkUploading(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-750 text-slate-350 font-bold text-xs rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white font-black text-xs rounded-xl flex items-center space-x-1.5"
                >
                  <Save size={14} />
                  <span>Upload Data</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
// Trigger Vercel Build 2
