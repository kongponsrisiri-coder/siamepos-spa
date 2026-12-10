// SPA-MENU-V2 — Treatment menu admin, reorganised + delete support.
// - Search box (filters by name + description + category name)
// - Show/Hide hidden treatments toggle
// - Grouped by category with treatment count
// - Per-treatment: Edit · Hide/Restore · 🗑 Delete (only if no bookings)
// - Per-category: Edit (rename) · 🗑 Delete (moves treatments to "Uncategorised")
// - Treatments without a category appear under "Uncategorised" at the end

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { api } from '../../api.js';
import { parseTherapistIds, allowedNames, otherLengths, baseTreatmentName } from '../../treatmentStaff.js'; // SPA-TREATMENT-STAFF-001

// online_bookable comes back as a real boolean from the cloud (Postgres) but as
// an integer 0/1 from the till's local SQLite. `x !== false` wrongly treats 0 as
// ON — which made an in-store-only treatment redraw as ticked after save/reopen.
// Coerce properly: OFF only for an explicit falsey flag (false / 0 / '0');
// default ON when the value is unset (new treatment).
const isOnlineBookable = (v) => !(v === false || v === 0 || v === '0');

function fmtMoney(n) { return '£' + Number(n || 0).toFixed(2); }
function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function TreatmentMenuSection() {
  const [treatments, setTreatments] = useState([]);
  const [categories, setCategories] = useState([]);
  const [editing,    setEditing]    = useState(null);  // treatment edit modal
  const [editingCat, setEditingCat] = useState(null);  // category edit modal
  const [newCatName, setNewCatName] = useState('');
  const [search,     setSearch]     = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [catFilter,  setCatFilter]  = useState('all'); // 'all' | category id | '__none__' — focus one category, like the restaurant Menu
  const [collapsed,  setCollapsed]  = useState({});    // catId → bool
  const [therapists, setTherapists] = useState([]);    // SPA-TREATMENT-STAFF-001 — for "Who can do it"

  const load = useCallback(async () => {
    const [t, c, th] = await Promise.all([
      api.get('/treatments?include_inactive=1&with_booking_count=1'),
      api.get('/treatments/categories'),
      api.get('/therapists').catch(() => ({ therapists: [] })),
    ]);
    setTreatments(t.treatments);
    setCategories(c.categories);
    setTherapists(th.therapists || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function addCategory() {
    if (!newCatName.trim()) return;
    await api.post('/treatments/categories', { name: newCatName.trim() });
    setNewCatName('');
    load();
  }
  async function deleteCategory(c) {
    if (!confirm(`Delete category "${c.name}"? Treatments in it will move to "Uncategorised".`)) return;
    await api.del(`/treatments/categories/${c.id}`);
    load();
  }
  async function saveCategoryEdit() {
    if (!editingCat?.name?.trim()) return;
    await api.put(`/treatments/categories/${editingCat.id}`, { name: editingCat.name.trim() });
    setEditingCat(null);
    load();
  }

  async function hideTreatment(t) {
    if (!confirm(`Hide "${t.name}" from the booking menu? Past bookings stay visible.`)) return;
    await api.del(`/treatments/${t.id}`);
    load();
  }
  async function restoreTreatment(t) {
    await api.put(`/treatments/${t.id}`, { active: true });
    load();
  }
  async function hardDeleteTreatment(t) {
    if (!confirm(`Permanently delete "${t.name}"? This cannot be undone.`)) return;
    try {
      await api.del(`/treatments/${t.id}?hard=1`);
      load();
    } catch (e) {
      alert(e.message || 'Could not delete');
    }
  }

  function openNew(categoryId) {
    setEditing({
      name: '', duration_minutes: 60, price: 0, description: '',
      category_id: categoryId || categories[0]?.id || null,
      online_bookable: true,
      staffIds: [], staffLimited: false, staffAllLengths: true,
    });
  }
  // SPA-TREATMENT-STAFF-001 — open the editor with the treatment's "Who can
  // do it" list unpacked into tick-boxes.
  function openEdit(t) {
    const ids = parseTherapistIds(t.therapist_ids);
    setEditing({ ...t, staffIds: ids || [], staffLimited: !!ids, staffAllLengths: true, staffOrig: (ids || []).join(',') });
  }
  async function saveTreatment() {
    if (!editing.name) return alert('Name required');
    if (editing.staffLimited && !editing.staffIds.length) {
      return alert('Tick at least one therapist, or choose "Every therapist".');
    }
    const therapist_ids = editing.staffLimited ? editing.staffIds : [];
    const body = {
      name: editing.name,
      duration_minutes: Number(editing.duration_minutes),
      price: Number(editing.price),
      description: editing.description || null,
      category_id: editing.category_id || null,
      online_bookable: isOnlineBookable(editing.online_bookable),
      therapist_ids,
    };
    if (editing.id) await api.put(`/treatments/${editing.id}`, body);
    else            await api.post('/treatments', body);
    // Same list for the other lengths of this treatment (Highbury has
    // "Pregnancy Massage 45/60/90/120 mins") unless the box was unticked.
    // Only when the list was CHANGED here — a price edit on the 60 min must
    // not overwrite a different list someone set on the 120 min.
    const staffChanged = [...therapist_ids].sort((a, b) => a - b).join(',') !== (editing.staffOrig ?? '');
    if (editing.staffAllLengths && staffChanged) {
      for (const o of otherLengths(editing, treatments)) {
        await api.put(`/treatments/${o.id}`, { therapist_ids });
      }
    }
    setEditing(null);
    load();
  }

  // Filter + group
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return treatments.filter((t) => {
      if (!showHidden && !t.active) return false;
      if (!q) return true;
      const hay = [t.name, t.description, t.category_name].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [treatments, search, showHidden]);

  const grouped = useMemo(() => {
    // Build a category-id → array map, plus an "Uncategorised" bucket
    const byId = new Map();
    categories.forEach((c) => byId.set(c.id, { category: c, items: [] }));
    const uncategorised = [];
    filtered.forEach((t) => {
      if (t.category_id && byId.has(t.category_id)) byId.get(t.category_id).items.push(t);
      else uncategorised.push(t);
    });
    let result = Array.from(byId.values()).filter((g) => g.items.length > 0 || categories.length <= 8);
    if (uncategorised.length > 0) result.push({ category: { id: null, name: 'Uncategorised' }, items: uncategorised });
    // Category drop-list — focus a single category (like the restaurant Menu).
    if (catFilter !== 'all') {
      result = result.filter((g) => String(g.category.id ?? '__none__') === catFilter);
    }
    return result;
  }, [filtered, categories, catFilter]);

  const totalActive = treatments.filter((t) => t.active).length;
  const totalHidden = treatments.filter((t) => !t.active).length;

  return (
    <div className="col">
      <div className="section-header">
        <div>
          <h2>Treatments</h2>
          <div className="sub">Your menu — {totalActive} active{totalHidden > 0 && `, ${totalHidden} hidden`}</div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button onClick={() => openNew()} className="primary">+ New treatment</button>
        </div>
      </div>

      {/* ── Search + filter bar ─────────────────────────────── */}
      <div className="card col">
        <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            placeholder="🔍 Search name, description or category…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ flex: 1, minWidth: 220 }}
          />
          {/* Category drop-list — focus one category at a time (like the restaurant Menu) */}
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            style={{ width: 'auto', minWidth: 180 }}
            title="Filter by category"
          >
            <option value="all">All categories</option>
            {categories.map((c) => {
              const count = treatments.filter((t) => t.category_id === c.id && (showHidden || t.active)).length;
              return <option key={c.id} value={String(c.id)}>{c.name} ({count})</option>;
            })}
            {treatments.some((t) => !t.category_id || !categories.find((c) => c.id === t.category_id)) && (
              <option value="__none__">Uncategorised</option>
            )}
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--muted)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={showHidden}
              onChange={(e) => setShowHidden(e.target.checked)}
            />
            Show hidden ({totalHidden})
          </label>
        </div>
      </div>

      {/* ── Categories admin ──────────────────────────────── */}
      <div className="card col">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>Categories</h3>
          <span className="muted" style={{ fontSize: 12 }}>Tap a pill to edit</span>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {categories.length === 0 && <span className="muted">No categories yet — add one below.</span>}
          {categories.map((c) => {
            const count = treatments.filter((t) => t.category_id === c.id).length;
            return (
              <span
                key={c.id}
                onClick={() => setEditingCat({ ...c })}
                style={{
                  background: '#f3f4f6',
                  color: 'var(--text)',
                  borderRadius: 14,
                  padding: '4px 12px',
                  fontSize: 13,
                  cursor: 'pointer',
                  border: '1px solid var(--border)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
                title="Click to rename or delete"
              >
                {c.name}
                <span className="muted" style={{ fontSize: 11 }}>· {count}</span>
              </span>
            );
          })}
        </div>
        <div className="row">
          <input
            placeholder="New category name"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addCategory()}
          />
          <button onClick={addCategory} disabled={!newCatName.trim()}>+ Add category</button>
        </div>
      </div>

      {/* ── Treatments grouped by category ────────────────── */}
      {grouped.length === 0 && (
        <div className="card muted">
          {search ? `No treatments match "${search}"` : 'No treatments yet — tap + New treatment to add one.'}
        </div>
      )}
      {grouped.map(({ category, items }) => {
        const catId = category.id || '__none__';
        const isCollapsed = collapsed[catId];
        return (
          <div key={catId} className="card col">
            <div
              className="row"
              style={{ justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
              onClick={() => setCollapsed((s) => ({ ...s, [catId]: !s[catId] }))}
            >
              <h3 style={{ margin: 0 }}>
                <span style={{ fontSize: 12, marginRight: 6, color: 'var(--muted)' }}>{isCollapsed ? '▶' : '▼'}</span>
                {category.name}
                <span className="muted" style={{ fontSize: 12, marginLeft: 8, fontWeight: 400 }}>
                  ({items.length} treatment{items.length === 1 ? '' : 's'})
                </span>
              </h3>
              {category.id && (
                <button onClick={(e) => { e.stopPropagation(); openNew(category.id); }} style={{ fontSize: 12, padding: '4px 10px' }}>
                  + Add to "{category.name}"
                </button>
              )}
            </div>
            {!isCollapsed && (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ color: 'var(--muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                      <th style={{ padding: '6px 4px', textAlign: 'left' }}>Name</th>
                      <th style={{ padding: '6px 4px', textAlign: 'left' }}>Duration</th>
                      <th style={{ padding: '6px 4px', textAlign: 'right' }}>Price</th>
                      <th style={{ padding: '6px 4px', textAlign: 'right' }}>Bookings</th>
                      <th style={{ padding: '6px 4px', textAlign: 'right' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((t) => {
                      const canHardDelete = Number(t.booking_count || 0) === 0;
                      return (
                        <tr key={t.id} style={{ borderTop: '1px solid var(--border)', opacity: t.active ? 1 : 0.6 }}>
                          <td style={{ padding: '8px 4px' }}>
                            <div style={{ fontWeight: 600 }}>
                              {t.name}
                              {!t.active && <span style={{ marginLeft: 8, background: '#f3f4f6', color: 'var(--muted)', fontSize: 11, padding: '1px 8px', borderRadius: 10 }}>hidden</span>}
                              {t.active && !isOnlineBookable(t.online_bookable) && (
                                <span title="Not shown on the public booking widget" style={{ marginLeft: 8, background: '#fef3c7', color: '#92400e', fontSize: 11, padding: '1px 8px', borderRadius: 10, fontWeight: 700 }}>
                                  🚫 in-store only
                                </span>
                              )}
                              {parseTherapistIds(t.therapist_ids) && (
                                <span title="Only these therapists can be booked for it online" style={{ marginLeft: 8, background: '#ede9fe', color: '#5b21b6', fontSize: 11, padding: '1px 8px', borderRadius: 10, fontWeight: 700 }}>
                                  👤 {allowedNames(parseTherapistIds(t.therapist_ids), therapists)} only
                                </span>
                              )}
                            </div>
                            {t.description && (
                              <div className="muted" style={{ fontSize: 11 }}>{t.description}</div>
                            )}
                          </td>
                          <td style={{ padding: '8px 4px' }}>{t.duration_minutes} min</td>
                          <td style={{ padding: '8px 4px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>{fmtMoney(t.price)}</td>
                          <td style={{ padding: '8px 4px', textAlign: 'right' }}>
                            {Number(t.booking_count || 0) > 0 ? (
                              <span style={{ color: 'var(--muted)', fontSize: 11 }} title={`last booked ${fmtDate(t.last_booked_at)}`}>
                                {t.booking_count}
                              </span>
                            ) : <span className="muted">—</span>}
                          </td>
                          <td style={{ padding: '8px 4px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <button onClick={() => openEdit(t)} style={{ fontSize: 12, padding: '4px 10px' }}>Edit</button>
                            {' '}
                            {t.active ? (
                              <button onClick={() => hideTreatment(t)} style={{ fontSize: 12, padding: '4px 10px' }}>Hide</button>
                            ) : (
                              <button onClick={() => restoreTreatment(t)} style={{ fontSize: 12, padding: '4px 10px', color: '#16a34a', borderColor: '#16a34a' }}>Restore</button>
                            )}
                            {' '}
                            <button
                              onClick={() => hardDeleteTreatment(t)}
                              disabled={!canHardDelete}
                              title={canHardDelete ? 'Permanently delete' : `Cannot delete — has ${t.booking_count} booking(s). Hide it instead.`}
                              style={{ fontSize: 12, padding: '4px 10px', color: canHardDelete ? '#991b1b' : '#9ca3af', borderColor: canHardDelete ? '#fca5a5' : 'var(--border)' }}
                            >🗑</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}

      {/* ── Edit / new treatment modal ─────────────────────── */}
      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{editing.id ? 'Edit treatment' : 'New treatment'}</h3>
            <div className="col">
              <div><label>Name</label><input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></div>
              <div>
                <label>Category</label>
                <select value={editing.category_id || ''} onChange={(e) => setEditing({ ...editing, category_id: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">— Uncategorised —</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="row">
                <div style={{ flex: 1 }}><label>Duration (min)</label><input type="number" value={editing.duration_minutes} onChange={(e) => setEditing({ ...editing, duration_minutes: e.target.value })} /></div>
                <div style={{ flex: 1 }}><label>Price (£)</label><input type="number" step="0.5" value={editing.price} onChange={(e) => setEditing({ ...editing, price: e.target.value })} /></div>
              </div>
              <div><label>Description</label><textarea rows={2} value={editing.description || ''} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></div>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', padding: '8px 10px', background: !isOnlineBookable(editing.online_bookable) ? '#fef3c7' : '#f0fdf4', border: `1px solid ${!isOnlineBookable(editing.online_bookable) ? '#fcd34d' : '#86efac'}`, borderRadius: 6 }}>
                <input
                  type="checkbox"
                  style={{ width: 'auto', accentColor: '#16a34a' }}
                  checked={isOnlineBookable(editing.online_bookable)}
                  onChange={(e) => setEditing({ ...editing, online_bookable: e.target.checked })}
                />
                <span>
                  <strong>🌐 Show on online booking widget</strong>
                  <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                    Untick to keep this treatment for in-store / phone bookings only — customers won't see it on your website.
                  </div>
                </span>
              </label>
              {/* SPA-TREATMENT-STAFF-001 — Who can do this treatment */}
              <div style={{ padding: '8px 10px', border: `1px solid ${editing.staffLimited ? '#c4b5fd' : 'var(--border)'}`, background: editing.staffLimited ? '#f5f3ff' : 'transparent', borderRadius: 6 }}>
                <strong>👤 Who can do this treatment</strong>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', marginTop: 6 }}>
                  <input type="radio" style={{ width: 'auto' }} checked={!editing.staffLimited}
                    onChange={() => setEditing({ ...editing, staffLimited: false })} />
                  Every therapist
                </label>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', marginTop: 4 }}>
                  <input type="radio" style={{ width: 'auto' }} checked={!!editing.staffLimited}
                    onChange={() => setEditing({ ...editing, staffLimited: true })} />
                  Only these therapists:
                </label>
                {editing.staffLimited && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', margin: '6px 0 0 24px' }}>
                    {therapists.length === 0 && <span className="muted" style={{ fontSize: 12 }}>No therapists yet — add them under Therapists.</span>}
                    {therapists.map((th) => (
                      <label key={th.id} style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: 13 }}>
                        <input type="checkbox" style={{ width: 'auto', accentColor: '#7c3aed' }}
                          checked={editing.staffIds.includes(th.id)}
                          onChange={(e) => setEditing({
                            ...editing,
                            staffIds: e.target.checked
                              ? [...editing.staffIds, th.id]
                              : editing.staffIds.filter((x) => x !== th.id),
                          })} />
                        {th.name}
                      </label>
                    ))}
                  </div>
                )}
                <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
                  Online, customers can only book this with the therapists ticked, on days they work. At the till you can still pick someone else, with a warning.
                </div>
                {otherLengths(editing, treatments).length > 0 && (
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', marginTop: 6, fontSize: 13 }}>
                    <input type="checkbox" style={{ width: 'auto' }} checked={!!editing.staffAllLengths}
                      onChange={(e) => setEditing({ ...editing, staffAllLengths: e.target.checked })} />
                    Same for all {otherLengths(editing, treatments).length + 1} lengths of “{baseTreatmentName(editing)}”
                  </label>
                )}
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button onClick={() => setEditing(null)}>Cancel</button>
                <button className="primary" onClick={saveTreatment}>Save</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Edit / delete category modal ───────────────────── */}
      {editingCat && (
        <div className="modal-backdrop" onClick={() => setEditingCat(null)}>
          <div className="modal" style={{ maxWidth: 380 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Edit category</h3>
            <div className="col">
              <div>
                <label>Category name</label>
                <input value={editingCat.name} onChange={(e) => setEditingCat({ ...editingCat, name: e.target.value })} />
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                {treatments.filter((t) => t.category_id === editingCat.id).length} treatment{treatments.filter((t) => t.category_id === editingCat.id).length === 1 ? '' : 's'} use this category.
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <button onClick={() => deleteCategory(editingCat)} style={{ color: '#991b1b', borderColor: '#fca5a5' }}>🗑 Delete</button>
                <div className="row" style={{ gap: 6 }}>
                  <button onClick={() => setEditingCat(null)}>Cancel</button>
                  <button className="primary" onClick={saveCategoryEdit} disabled={!editingCat.name.trim()}>Save</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
