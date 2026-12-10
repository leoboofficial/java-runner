import React, { useEffect, useMemo, useState } from 'react';
import { EseStudentMapping, Exercise, StudentRecord } from '../../types';
import {
  CheckCircle2,
  ClipboardList,
  RefreshCw,
  Save,
  Search,
  Shuffle,
  Trash2,
  AlertTriangle,
  Users,
} from 'lucide-react';

interface EseMappingPanelProps {
  students: StudentRecord[];
  exercises: Exercise[];
  eseMappings: EseStudentMapping[];
  onSaveMappings: (mappings: EseStudentMapping[]) => Promise<void> | void;
  onRefreshFromSheet?: () => void;
  onOpenExercisesTab?: () => void;
}

export const EseMappingPanel: React.FC<EseMappingPanelProps> = ({
  students,
  exercises,
  eseMappings,
  onSaveMappings,
  onRefreshFromSheet,
  onOpenExercisesTab,
}) => {
  const eseExercises = useMemo(
    () => exercises.filter((ex) => (ex.assessmentType === 'ESE' ? 'ESE' : 'LAB') === 'ESE'),
    [exercises]
  );

  // Local draft map keyed by clean uppercase RegNo (or lowercase email)
  const buildMapFromProps = (list: EseStudentMapping[]): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    list.forEach((m) => {
      const key = (m.regNo || m.studentEmail || '').trim().toUpperCase();
      if (key) {
        out[key] = Array.from(new Set(m.exerciseIds || []));
      }
    });
    return out;
  };

  const [draftMap, setDraftMap] = useState<Record<string, string[]>>(() =>
    buildMapFromProps(eseMappings)
  );
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'MAPPED' | 'UNMAPPED'>('ALL');
  const [bulkExerciseId, setBulkExerciseId] = useState<string>('');

  useEffect(() => {
    setDraftMap(buildMapFromProps(eseMappings));
    setHasUnsavedChanges(false);
  }, [eseMappings]);

  useEffect(() => {
    if (eseExercises.length > 0 && !eseExercises.some((e) => e.id === bulkExerciseId)) {
      setBulkExerciseId(eseExercises[0].id);
    }
  }, [eseExercises, bulkExerciseId]);

  const getStudentKey = (stu: StudentRecord): string =>
    (stu.regNo || stu.email || '').trim().toUpperCase();

  const toggleExerciseForStudent = (stu: StudentRecord, exId: string) => {
    const key = getStudentKey(stu);
    if (!key) return;
    setDraftMap((prev) => {
      const current = prev[key] || [];
      const exists = current.includes(exId);
      const next = exists ? current.filter((id) => id !== exId) : [...current, exId];
      return { ...prev, [key]: next };
    });
    setHasUnsavedChanges(true);
  };

  const handleAutoDistribute = () => {
    if (eseExercises.length === 0 || students.length === 0) return;
    const next: Record<string, string[]> = { ...draftMap };
    students.forEach((stu, idx) => {
      const key = getStudentKey(stu);
      if (!key) return;
      const assigned = eseExercises[idx % eseExercises.length];
      next[key] = [assigned.id];
    });
    setDraftMap(next);
    setHasUnsavedChanges(true);
  };

  const handleAssignOneToAll = () => {
    if (!bulkExerciseId || students.length === 0) return;
    const next: Record<string, string[]> = { ...draftMap };
    students.forEach((stu) => {
      const key = getStudentKey(stu);
      if (key) next[key] = [bulkExerciseId];
    });
    setDraftMap(next);
    setHasUnsavedChanges(true);
  };

  const handleClearAll = () => {
    const next: Record<string, string[]> = {};
    students.forEach((stu) => {
      const key = getStudentKey(stu);
      if (key) next[key] = [];
    });
    setDraftMap(next);
    setHasUnsavedChanges(true);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const validIds = new Set(eseExercises.map((e) => e.id));
      const payload: EseStudentMapping[] = [];
      const seenKeys = new Set<string>();

      students.forEach((stu) => {
        const key = getStudentKey(stu);
        if (!key) return;
        seenKeys.add(key);
        const ids = (draftMap[key] || []).filter((id) => validIds.has(id));
        if (ids.length > 0) {
          payload.push({
            regNo: (stu.regNo || '').trim().toUpperCase(),
            studentEmail: (stu.email || '').trim().toLowerCase(),
            studentName: (stu.name || '').trim(),
            exerciseIds: ids,
          });
        }
      });

      // Preserve any existing mappings for students not currently in the loaded roster list
      eseMappings.forEach((existing) => {
        const key = (existing.regNo || existing.studentEmail || '').trim().toUpperCase();
        if (!key || seenKeys.has(key)) return;
        const ids = (draftMap[key] || existing.exerciseIds || []).filter((id) => validIds.has(id));
        if (ids.length > 0) {
          payload.push({
            ...existing,
            exerciseIds: ids,
          });
        }
      });

      await onSaveMappings(payload);
      setHasUnsavedChanges(false);
    } finally {
      setIsSaving(false);
    }
  };

  const validEseIdSet = useMemo(() => new Set(eseExercises.map((e) => e.id)), [eseExercises]);

  const mappedCount = useMemo(
    () =>
      students.filter((stu) => {
        const key = getStudentKey(stu);
        const ids = (draftMap[key] || []).filter((id) => validEseIdSet.has(id));
        return ids.length > 0;
      }).length,
    [students, draftMap, validEseIdSet]
  );

  const assignmentCountsByEx = useMemo(() => {
    const map: Record<string, number> = {};
    eseExercises.forEach((ex) => {
      map[ex.id] = 0;
    });
    students.forEach((stu) => {
      const key = getStudentKey(stu);
      (draftMap[key] || []).forEach((id) => {
        if (map[id] !== undefined) map[id]++;
      });
    });
    return map;
  }, [students, draftMap, eseExercises]);

  const filteredStudents = useMemo(() => {
    const term = search.trim().toLowerCase();
    return students.filter((stu) => {
      const key = getStudentKey(stu);
      const assignedIds = (draftMap[key] || []).filter((id) => validEseIdSet.has(id));
      if (filterMode === 'MAPPED' && assignedIds.length === 0) return false;
      if (filterMode === 'UNMAPPED' && assignedIds.length > 0) return false;
      if (!term) return true;
      return (
        stu.name.toLowerCase().includes(term) ||
        stu.regNo.toLowerCase().includes(term) ||
        stu.email.toLowerCase().includes(term)
      );
    });
  }, [students, draftMap, validEseIdSet, filterMode, search]);

  return (
    <div className="mt-4 bg-white border border-rose-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
      {/* Header & Save Action */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
            <ClipboardList className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-black text-slate-900">
                ESE Practical Question Mapping (Per Student)
              </h3>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                {mappedCount} / {students.length} Students Mapped
              </span>
              {hasUnsavedChanges && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                  Unsaved Changes
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-600 mt-0.5">
              Map specific ESE question(s) to each student. During ESE mode, students see{' '}
              <strong>ONLY</strong> the question(s) mapped to them here (regular Lab exercises &amp; PDF export stay hidden).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRefreshFromSheet && (
            <button
              type="button"
              onClick={onRefreshFromSheet}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition"
              title="Sync students, ESE questions, and mappings from Google Sheet"
            >
              <RefreshCw className="w-3.5 h-3.5 text-indigo-600" />
              <span>Sync Sheet</span>
            </button>
          )}
          <button
            type="button"
            disabled={isSaving || eseExercises.length === 0}
            onClick={handleSave}
            className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1.5 shadow-xs transition disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isSaving ? 'Saving to Sheet...' : 'Save ESE Mappings to Sheet'}</span>
          </button>
        </div>
      </div>

      {/* Warning if no ESE exercises exist */}
      {eseExercises.length === 0 ? (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">No ESE Practical Questions Found</div>
              <div className="text-[11px] text-amber-800 mt-0.5">
                Go to <strong>Exercises &amp; Test Cases</strong> and add/edit questions with{' '}
                <strong>Assessment Type = ESE Practical</strong> so you can assign them to students here.
              </div>
            </div>
          </div>
          {onOpenExercisesTab && (
            <button
              type="button"
              onClick={onOpenExercisesTab}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0 transition"
            >
              Open Exercises &amp; Test Cases
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Available ESE Exercises Strip */}
          <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
            <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider px-1">
              ESE Questions ({eseExercises.length}):
            </span>
            {eseExercises.map((ex, idx) => (
              <div
                key={ex.id}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] flex items-center gap-1.5 shadow-2xs"
              >
                <span className="font-mono font-bold text-rose-700">Q{idx + 1}</span>
                <span className="font-semibold text-slate-800 max-w-44 truncate">{ex.title}</span>
                <span className="text-[10px] font-mono text-slate-500">({ex.id})</span>
                <span className="px-1.5 py-0.2 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                  {assignmentCountsByEx[ex.id] || 0} stu
                </span>
              </div>
            ))}
          </div>

          {/* Search, Filter & Bulk Assignment Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-52 max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search student name, Reg No, email..."
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-rose-500"
                />
              </div>
              <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                {(['ALL', 'MAPPED', 'UNMAPPED'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setFilterMode(m)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition ${
                      filterMode === m
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {m === 'ALL'
                      ? `All (${students.length})`
                      : m === 'MAPPED'
                      ? `Mapped (${mappedCount})`
                      : `Unmapped (${students.length - mappedCount})`}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleAutoDistribute}
                disabled={students.length === 0}
                className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold flex items-center gap-1 transition"
                title="Automatically distribute ESE questions evenly across all students"
              >
                <Shuffle className="w-3.5 h-3.5" />
                <span>Auto-Distribute Evenly</span>
              </button>

              <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg p-0.5">
                <select
                  value={bulkExerciseId}
                  onChange={(e) => setBulkExerciseId(e.target.value)}
                  className="bg-white border border-slate-200 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-800 max-w-44 focus:outline-none"
                >
                  {eseExercises.map((ex, idx) => (
                    <option key={ex.id} value={ex.id}>
                      Q{idx + 1}: {ex.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAssignOneToAll}
                  className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold transition"
                >
                  Assign to All
                </button>
              </div>

              <button
                type="button"
                onClick={handleClearAll}
                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-700 border border-slate-200 text-xs font-semibold flex items-center gap-1 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>
          </div>

          {/* Student Mapping Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase font-bold text-[10px] border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3">Student &amp; Reg No</th>
                    <th className="py-2.5 px-3">Map ESE Question(s)</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {students.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-8 text-center text-slate-400">
                        <Users className="w-6 h-6 mx-auto mb-1 text-slate-300" />
                        No enrolled students found in the Students Google Sheet tab.
                      </td>
                    </tr>
                  ) : filteredStudents.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-6 text-center text-slate-400">
                        No students match your search/filter.
                      </td>
                    </tr>
                  ) : (
                    filteredStudents.map((stu) => {
                      const key = getStudentKey(stu);
                      const assignedIds = (draftMap[key] || []).filter((id) => validEseIdSet.has(id));
                      return (
                        <tr key={key} className="hover:bg-slate-50/70 transition">
                          <td className="py-2.5 px-3 align-top">
                            <div className="font-bold text-slate-900">{stu.name}</div>
                            <div className="font-mono text-[11px] text-indigo-600">{stu.regNo}</div>
                            <div className="text-[10px] text-slate-500 font-mono">{stu.email}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap gap-1.5">
                              {eseExercises.map((ex, idx) => {
                                const checked = assignedIds.includes(ex.id);
                                return (
                                  <button
                                    key={ex.id}
                                    type="button"
                                    onClick={() => toggleExerciseForStudent(stu, ex.id)}
                                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 transition ${
                                      checked
                                        ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                                        : 'bg-white text-slate-700 border-slate-300 hover:border-rose-300 hover:bg-rose-50/40'
                                    }`}
                                    title={`${ex.id}: ${ex.title}`}
                                  >
                                    <span className="font-mono font-bold">Q{idx + 1}</span>
                                    <span className="max-w-36 truncate">{ex.title}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right align-top whitespace-nowrap">
                            {assignedIds.length > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                {assignedIds.length} Assigned
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                Unassigned
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
