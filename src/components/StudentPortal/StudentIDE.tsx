import React, { useState, useEffect, useRef } from 'react';
import { Exercise, Submission, Violation, User, SystemSettings, ExecutionResult } from '../../types';
import {
  Play,
  Send,
  RotateCcw,
  Maximize2,
  Minimize2,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  Terminal,
  FileCode,
  Eye,
  Save,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  RefreshCw,
  LogOut,
  Lock,
} from 'lucide-react';
import { JavaRunnerService } from '../../services/javaRunner';
import { SheetService } from '../../services/sheetService';
import { getOrCreateDeviceId, getSavedPersonalEmail } from '../../utils/deviceAudit';

interface StudentIDEProps {
  currentUser: User;
  exercises: Exercise[];
  onSubmitCode: (submission: Submission, localViolations: Violation[]) => void;
  settings: SystemSettings;
  preselectedExerciseId?: string | null;
  isEseMode?: boolean;
  onExitEseExam?: () => void;
}

interface CachedExerciseResults {
  publicTestResult: ExecutionResult | null;
  privateTestResult: ExecutionResult | null;
  officialStatus: string | null;
  consoleOutput?: string;
  consoleIsError?: boolean;
}

const DEFAULT_STARTER_CODE = `import java.util.Scanner;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        \n    }\n}`;

const getStarterCode = (ex?: Exercise): string =>
  ex?.starterCode && ex.starterCode.trim().length > 0 ? ex.starterCode : DEFAULT_STARTER_CODE;

export const StudentIDE: React.FC<StudentIDEProps> = ({
  currentUser,
  exercises,
  onSubmitCode,
  settings,
  preselectedExerciseId,
  isEseMode = false,
  onExitEseExam,
}) => {
  const isStrictEseStudent = Boolean(isEseMode && currentUser.role === 'STUDENT');
  const isCopyPasteBlocked = Boolean(settings.blockCopyPaste || isStrictEseStudent);
  const now = Date.now();
  const activeExercises = exercises.filter((ex) => {
    const open = new Date(ex.openTime).getTime();
    const close = new Date(ex.closeTime).getTime();
    return now >= open && now <= close;
  });

  const studentDraftPrefix = (currentUser.regNo || currentUser.email || 'guest')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');

  const getDraftStorageKey = (exId: string) => `javalab_draft_${studentDraftPrefix}_${exId}`;

  const readStoredDraft = (exId: string): { code: string; savedAt: string; updatedAtMs?: number } | null => {
    const key = getDraftStorageKey(exId);
    const tryParse = (raw: string | null) => {
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.code === 'string') {
        return {
          code: parsed.code,
          savedAt: String(parsed.savedAt || 'Saved'),
          updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : undefined,
        };
      }
      return null;
    };

    try {
      const fromLocal = tryParse(localStorage.getItem(key));
      if (fromLocal) return fromLocal;
    } catch {
      // Ignore storage read errors
    }
    try {
      const fromSession = tryParse(sessionStorage.getItem(key));
      if (fromSession) return fromSession;
    } catch {
      // Ignore sessionStorage read errors
    }
    return null;
  };

  const writeStoredDraft = (
    exId: string,
    draftCode: string
  ): { ok: boolean; savedAt: string } => {
    const savedAt = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const key = getDraftStorageKey(exId);
    const payload = JSON.stringify({
      code: draftCode,
      savedAt,
      updatedAtMs: Date.now(),
    });

    let localOk = false;
    try {
      localStorage.setItem(key, payload);
      localOk = localStorage.getItem(key) === payload;
    } catch {
      // Attempt to free bloated unused caches and retry once
      try {
        localStorage.removeItem('javalab_pro_evaluations');
        localStorage.removeItem('javalab_pro_login_audit');
        localStorage.setItem(key, payload);
        localOk = localStorage.getItem(key) === payload;
      } catch {
        localOk = false;
      }
    }

    let sessionOk = false;
    try {
      sessionStorage.setItem(key, payload);
      sessionOk = sessionStorage.getItem(key) === payload;
    } catch {
      sessionOk = false;
    }

    return { ok: localOk || sessionOk, savedAt };
  };

  const removeStoredDraft = (exId: string) => {
    const key = getDraftStorageKey(exId);
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  };

  const initialEx =
    (preselectedExerciseId && exercises.find((e) => e.id === preselectedExerciseId)) ||
    activeExercises[0] ||
    exercises[0];

  const [selectedEx, setSelectedEx] = useState<Exercise | undefined>(initialEx);

  const [draftsByEx, setDraftsByEx] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    exercises.forEach((ex) => {
      const stored = readStoredDraft(ex.id);
      if (stored) {
        map[ex.id] = stored.code;
      }
    });
    return map;
  });

  const [savedTimeByEx, setSavedTimeByEx] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    exercises.forEach((ex) => {
      const stored = readStoredDraft(ex.id);
      if (stored) {
        map[ex.id] = stored.savedAt || 'Saved';
      }
    });
    return map;
  });

  const [resultsByEx, setResultsByEx] = useState<Record<string, CachedExerciseResults>>({});

  const [code, setCode] = useState<string>(() => {
    if (!initialEx) return DEFAULT_STARTER_CODE;
    const stored = readStoredDraft(initialEx.id);
    return stored ? stored.code : getStarterCode(initialEx);
  });

  const [isRunningPublic, setIsRunningPublic] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [publicTestResult, setPublicTestResult] = useState<ExecutionResult | null>(null);
  const [privateTestResult, setPrivateTestResult] = useState<ExecutionResult | null>(null);
  const [officialStatus, setOfficialStatus] = useState<string | null>(null);
  const [activeConsoleTab, setActiveConsoleTab] = useState<'tests' | 'output' | 'violations'>('tests');

  const [useCustomInput, setUseCustomInput] = useState(false);
  const [customInputText, setCustomInputText] = useState('');
  const [customOutputText, setCustomOutputText] = useState('');
  const [consoleIsError, setConsoleIsError] = useState(false);

  const [justSaved, setJustSaved] = useState<'cloud' | 'local' | false>(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [isSyncingCloudDrafts, setIsSyncingCloudDrafts] = useState(false);
  const [cloudSyncedByEx, setCloudSyncedByEx] = useState<Record<string, string>>({});
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const [localViolations, setLocalViolations] = useState<Violation[]>([]);
  const [recentViolationWarning, setRecentViolationWarning] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );
  const [isFocusLost, setIsFocusLost] = useState(false);
  const [isExitingEse, setIsExitingEse] = useState(false);

  const latestCodeRef = useRef(code);
  latestCodeRef.current = code;
  const selectedExRef = useRef(selectedEx);
  selectedExRef.current = selectedEx;
  const draftsByExRef = useRef(draftsByEx);
  draftsByExRef.current = draftsByEx;
  const savedTimeByExRef = useRef(savedTimeByEx);
  savedTimeByExRef.current = savedTimeByEx;
  const hasUserEditedRef = useRef<Record<string, boolean>>({});
  const lastCloudCodeRef = useRef<Record<string, string>>({});
  const isExitingEseRef = useRef(false);
  const lastTabSwitchLogRef = useRef(0);
  const lastShortcutLogRef = useRef(0);

  // Sync a single exercise's code to Google Sheets Drafts tab (+ local cache mirror)
  const syncExerciseDraftToSheet = async (
    exId: string,
    draftCode: string,
    options?: { interactive?: boolean }
  ): Promise<boolean> => {
    const { ok: localOk, savedAt } = writeStoredDraft(exId, draftCode);
    if (localOk) {
      savedTimeByExRef.current = { ...savedTimeByExRef.current, [exId]: savedAt };
      setSavedTimeByEx((prev) => ({ ...prev, [exId]: savedAt }));
    }

    const sheetUrl = settings.googleSheetsUrl;
    if (!sheetUrl || !sheetUrl.startsWith('http') || (!currentUser.regNo && !currentUser.email)) {
      if (options?.interactive) {
        if (localOk) {
          setSaveErrorMsg('Saved locally (Google Sheet URL not configured).');
          setJustSaved('local');
          setTimeout(() => setJustSaved(false), 1800);
        } else {
          setSaveErrorMsg('Could not save draft: Google Sheet & browser storage unavailable.');
        }
      }
      return false;
    }

    if (options?.interactive) {
      setIsSavingDraft(true);
      setSaveErrorMsg(null);
    }

    const cloudRes = await SheetService.saveDraft(sheetUrl, {
      studentEmail: currentUser.email || '',
      regNo: currentUser.regNo || '',
      exerciseId: exId,
      code: draftCode,
    });

    if (options?.interactive) {
      setIsSavingDraft(false);
    }

    if (cloudRes.success) {
      lastCloudCodeRef.current[exId] = draftCode;
      const cloudTimeLabel = cloudRes.updatedAt
        ? new Date(cloudRes.updatedAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        : savedAt;
      savedTimeByExRef.current = { ...savedTimeByExRef.current, [exId]: cloudTimeLabel };
      setSavedTimeByEx((prev) => ({ ...prev, [exId]: cloudTimeLabel }));
      setCloudSyncedByEx((prev) => ({ ...prev, [exId]: cloudTimeLabel }));
      setSaveErrorMsg(null);
      if (options?.interactive) {
        setJustSaved('cloud');
        setTimeout(() => setJustSaved(false), 2000);
      }
      return true;
    }

    if (options?.interactive) {
      if (localOk) {
        setSaveErrorMsg(
          'Saved in browser only — redeploy Code.gs (New version) to enable Google Sheet Drafts sync.'
        );
        setJustSaved('local');
        setTimeout(() => setJustSaved(false), 1800);
      } else {
        setSaveErrorMsg('Could not save draft to Google Sheet or browser storage.');
      }
    }
    return false;
  };

  // Hydrate local drafts whenever exercises or student identity changes, and keep selectedEx valid
  useEffect(() => {
    if (exercises.length === 0) return;

    const hydratedDrafts: Record<string, string> = { ...draftsByExRef.current };
    const hydratedTimes: Record<string, string> = { ...savedTimeByExRef.current };
    let draftsChanged = false;
    let timesChanged = false;

    exercises.forEach((ex) => {
      const stored = readStoredDraft(ex.id);
      if (stored) {
        if (hydratedDrafts[ex.id] === undefined) {
          hydratedDrafts[ex.id] = stored.code;
          draftsChanged = true;
        }
        if (!hydratedTimes[ex.id]) {
          hydratedTimes[ex.id] = stored.savedAt || 'Saved';
          timesChanged = true;
        }
      }
    });

    if (draftsChanged) {
      draftsByExRef.current = hydratedDrafts;
      setDraftsByEx(hydratedDrafts);
    }
    if (timesChanged) {
      savedTimeByExRef.current = hydratedTimes;
      setSavedTimeByEx(hydratedTimes);
    }

    const curSelected = selectedExRef.current;
    if (curSelected) {
      const fresh = exercises.find((e) => e.id === curSelected.id);
      if (fresh) {
        if (fresh !== curSelected) {
          setSelectedEx(fresh);
        }
        const storedForCur = readStoredDraft(fresh.id);
        if (
          storedForCur &&
          !hasUserEditedRef.current[fresh.id] &&
          (latestCodeRef.current === DEFAULT_STARTER_CODE || latestCodeRef.current === getStarterCode(fresh)) &&
          storedForCur.code !== latestCodeRef.current
        ) {
          setCode(storedForCur.code);
        }
      } else {
        const fallback = activeExercises[0] || exercises[0];
        if (fallback) handleSelectExercise(fallback);
      }
    } else {
      const fallback = activeExercises[0] || exercises[0];
      if (fallback) handleSelectExercise(fallback);
    }
  }, [exercises, studentDraftPrefix]);

  // Fetch cross-device drafts from Google Sheet Drafts tab on login / IDE mount / manual sync
  const loadCloudDrafts = async () => {
    const sheetUrl = settings.googleSheetsUrl;
    if (!sheetUrl || !sheetUrl.startsWith('http') || exercises.length === 0) return;
    if (!currentUser.regNo && !currentUser.email) return;

    setIsSyncingCloudDrafts(true);
    const cloudDrafts = await SheetService.fetchDrafts(sheetUrl, currentUser.regNo, currentUser.email);
    setIsSyncingCloudDrafts(false);

    if (!cloudDrafts || cloudDrafts.length === 0) return;

    const nextDrafts = { ...draftsByExRef.current };
    const nextTimes = { ...savedTimeByExRef.current };
    const nextCloudSynced = { ...cloudSyncedByEx };
    let changed = false;

    cloudDrafts.forEach((cd) => {
      const ex = exercises.find((e) => e.id === cd.exerciseId);
      if (!ex) return;

      lastCloudCodeRef.current[cd.exerciseId] = cd.code;
      const local = readStoredDraft(cd.exerciseId);
      const parsedCloudMs = cd.updatedAt ? new Date(cd.updatedAt).getTime() : 0;
      const cloudTimeMs = !isNaN(parsedCloudMs) ? parsedCloudMs : 0;
      const localTimeMs = local?.updatedAtMs || 0;
      const cloudTimeLabel =
        cd.updatedAt && !isNaN(parsedCloudMs)
          ? new Date(parsedCloudMs).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })
          : 'Cloud';
      nextCloudSynced[cd.exerciseId] = cloudTimeLabel;

      const userEditedThisSession = Boolean(hasUserEditedRef.current[cd.exerciseId]);
      const shouldAdoptCloud =
        !userEditedThisSession && (!local || cloudTimeMs >= localTimeMs || localTimeMs === 0);

      if (shouldAdoptCloud && cd.code !== local?.code) {
        writeStoredDraft(cd.exerciseId, cd.code);
        nextDrafts[cd.exerciseId] = cd.code;
        nextTimes[cd.exerciseId] = cloudTimeLabel;
        changed = true;
        if (selectedExRef.current?.id === cd.exerciseId) {
          setCode(cd.code);
        }
      } else if (!nextTimes[cd.exerciseId] && cd.code) {
        nextDrafts[cd.exerciseId] = cd.code;
        nextTimes[cd.exerciseId] = cloudTimeLabel;
        changed = true;
      }
    });

    setCloudSyncedByEx(nextCloudSynced);
    if (changed) {
      draftsByExRef.current = nextDrafts;
      savedTimeByExRef.current = nextTimes;
      setDraftsByEx(nextDrafts);
      setSavedTimeByEx(nextTimes);
    }
  };

  useEffect(() => {
    loadCloudDrafts();
  }, [settings.googleSheetsUrl, currentUser.regNo, currentUser.email, exercises.length]);

  // Switch exercise when parent preselects one
  useEffect(() => {
    if (preselectedExerciseId) {
      const found = exercises.find((e) => e.id === preselectedExerciseId);
      if (found && found.id !== selectedEx?.id) {
        handleSelectExercise(found);
      }
    }
  }, [preselectedExerciseId, exercises]);

  // Fast local auto-save (300ms) for instant tab/program toggle reliability
  useEffect(() => {
    if (!selectedEx) return;
    const exId = selectedEx.id;
    const starter = getStarterCode(selectedEx);
    const hasExistingDraft = Boolean(savedTimeByExRef.current[exId] || readStoredDraft(exId));

    if (code === starter && !hasExistingDraft) return;

    const timer = setTimeout(() => {
      const { ok, savedAt } = writeStoredDraft(exId, code);
      if (ok) {
        setSaveErrorMsg(null);
        savedTimeByExRef.current = { ...savedTimeByExRef.current, [exId]: savedAt };
        setSavedTimeByEx((prev) => ({ ...prev, [exId]: savedAt }));
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [code, selectedEx?.id]);

  // Background Google Sheet cloud auto-save after 5s of typing inactivity when modified from last cloud snapshot
  useEffect(() => {
    if (!selectedEx) return;
    const exId = selectedEx.id;
    if (!hasUserEditedRef.current[exId]) return;
    const starter = getStarterCode(selectedEx);
    const lastCloud = lastCloudCodeRef.current[exId];
    if (code === lastCloud || (code === starter && lastCloud === undefined)) return;

    const cloudTimer = setTimeout(() => {
      syncExerciseDraftToSheet(exId, latestCodeRef.current, { interactive: false });
    }, 5000);

    return () => clearTimeout(cloudTimer);
  }, [code, selectedEx?.id]);

  // Flush any pending unsaved code immediately on page refresh/hide/unmount (+ sendBeacon to Google Sheets)
  useEffect(() => {
    const flushCurrentDraft = () => {
      const cur = selectedExRef.current;
      if (!cur) return;
      const latest = latestCodeRef.current;
      const starter = getStarterCode(cur);
      const hadDraft = Boolean(savedTimeByExRef.current[cur.id] || readStoredDraft(cur.id));
      if (latest !== starter || hadDraft) {
        writeStoredDraft(cur.id, latest);
      }
      if (
        hasUserEditedRef.current[cur.id] &&
        latest !== lastCloudCodeRef.current[cur.id] &&
        (latest !== starter || lastCloudCodeRef.current[cur.id] !== undefined) &&
        settings.googleSheetsUrl &&
        settings.googleSheetsUrl.startsWith('http') &&
        (currentUser.regNo || currentUser.email) &&
        typeof navigator !== 'undefined' &&
        typeof navigator.sendBeacon === 'function'
      ) {
        try {
          const blob = new Blob(
            [
              JSON.stringify({
                action: 'saveDraft',
                payload: {
                  studentEmail: currentUser.email || '',
                  regNo: currentUser.regNo || '',
                  exerciseId: cur.id,
                  code: latest,
                },
              }),
            ],
            { type: 'text/plain;charset=utf-8' }
          );
          navigator.sendBeacon(settings.googleSheetsUrl, blob);
          lastCloudCodeRef.current[cur.id] = latest;
        } catch {
          // Ignore beacon errors
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushCurrentDraft();
      }
    };

    window.addEventListener('beforeunload', flushCurrentDraft);
    window.addEventListener('pagehide', flushCurrentDraft);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      flushCurrentDraft();
      window.removeEventListener('beforeunload', flushCurrentDraft);
      window.removeEventListener('pagehide', flushCurrentDraft);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [studentDraftPrefix, settings.googleSheetsUrl]);

  // Helper to switch between programs cleanly and sync modified code to Google Sheets in background
  const handleSelectExercise = (targetEx: Exercise) => {
    const current = selectedExRef.current;
    if (current && current.id !== targetEx.id) {
      const currentCode = latestCodeRef.current;
      const starter = getStarterCode(current);
      const hadDraft = Boolean(savedTimeByExRef.current[current.id] || readStoredDraft(current.id));

      draftsByExRef.current = { ...draftsByExRef.current, [current.id]: currentCode };
      setDraftsByEx(draftsByExRef.current);
      if (currentCode !== starter || hadDraft) {
        if (currentCode !== lastCloudCodeRef.current[current.id]) {
          syncExerciseDraftToSheet(current.id, currentCode, { interactive: false });
        } else {
          const { ok, savedAt } = writeStoredDraft(current.id, currentCode);
          if (ok) {
            savedTimeByExRef.current = { ...savedTimeByExRef.current, [current.id]: savedAt };
            setSavedTimeByEx(savedTimeByExRef.current);
          }
        }
      }
    }

    const stored = readStoredDraft(targetEx.id);
    const nextCode = draftsByExRef.current[targetEx.id] ?? stored?.code ?? getStarterCode(targetEx);
    const cachedResults = resultsByEx[targetEx.id];

    setSelectedEx(targetEx);
    setCode(nextCode);
    setPublicTestResult(cachedResults?.publicTestResult ?? null);
    setPrivateTestResult(cachedResults?.privateTestResult ?? null);
    setOfficialStatus(cachedResults?.officialStatus ?? null);
    setCustomOutputText(cachedResults?.consoleOutput ?? '');
    setConsoleIsError(Boolean(cachedResults?.consoleIsError));
    setConfirmReset(false);
    setSaveErrorMsg(null);
  };

  const handleCodeChange = (newCode: string) => {
    setCode(newCode);
    if (selectedEx) {
      hasUserEditedRef.current[selectedEx.id] = true;
      draftsByExRef.current = { ...draftsByExRef.current, [selectedEx.id]: newCode };
      setDraftsByEx((prev) => ({ ...prev, [selectedEx.id]: newCode }));
    }
  };

  const handleManualSaveDraft = async () => {
    if (!selectedEx) return;
    const exId = selectedEx.id;
    const currentCode = latestCodeRef.current;

    draftsByExRef.current = { ...draftsByExRef.current, [exId]: currentCode };
    setDraftsByEx((prev) => ({ ...prev, [exId]: currentCode }));
    await syncExerciseDraftToSheet(exId, currentCode, { interactive: true });
  };

  useEffect(() => {
    const recordViolation = (type: Violation['type'], details: string, severity: 'low' | 'medium' | 'high' = 'medium') => {
      const newVio: Violation = {
        id: 'VIO_LOC_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        timestamp: new Date().toLocaleTimeString(),
        studentEmail: currentUser.email,
        personalEmail: currentUser.personalEmail || getSavedPersonalEmail() || '',
        deviceId: currentUser.deviceId || getOrCreateDeviceId(),
        regNo: currentUser.regNo || 'STUDENT',
        studentName: currentUser.name,
        exerciseId: selectedEx?.id || 'EX_GENERAL',
        exerciseTitle: selectedEx?.title || 'General Exam',
        type,
        details,
        severity,
      };
      setLocalViolations((prev) => [newVio, ...prev]);
      setRecentViolationWarning(`Anti-Cheating Triggered: ${type} - ${details}`);
      setActiveConsoleTab('violations');
      setTimeout(() => {
        setRecentViolationWarning(null);
      }, 5000);
    };

    const handleFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (active && isStrictEseStudent) {
        try {
          const kb = (navigator as any).keyboard;
          if (kb?.lock) {
            kb.lock(['Escape', 'Tab', 'AltLeft', 'AltRight'])
              .catch(() => kb.lock(['Escape', 'Tab']))
              .catch(() => kb.lock(['Escape']))
              .catch(() => {});
          }
        } catch {}
      }
      if (!active && !isExitingEseRef.current && (settings.enforceFullscreen || isStrictEseStudent)) {
        recordViolation('FULLSCREEN_EXIT', 'Exited mandatory exam fullscreen mode', isStrictEseStudent ? 'high' : 'medium');
      }
    };

    const handleVisibilityOrBlur = () => {
      if (!isStrictEseStudent && !settings.trackTabSwitches) return;
      if (isExitingEseRef.current) return;
      if (document.visibilityState === 'hidden' || !document.hasFocus()) {
        if (isStrictEseStudent) {
          setIsFocusLost(true);
        }
        const nowTs = Date.now();
        if (nowTs - lastTabSwitchLogRef.current < 2500) return;
        lastTabSwitchLogRef.current = nowTs;
        recordViolation('TAB_SWITCH', 'Window focus lost or Alt+Tab / tab switch detected during exam', 'high');
      }
    };

    const handleBlockedShortcutEvent = (ev: Event) => {
      if (!isStrictEseStudent) return;
      const custom = ev as CustomEvent<{ label?: string }>;
      const nowTs = Date.now();
      if (nowTs - lastShortcutLogRef.current < 1500) return;
      lastShortcutLogRef.current = nowTs;
      recordViolation(
        'DEVTOOLS_ATTEMPT',
        custom.detail?.label || 'Restricted browser shortcut blocked in ESE Exam mode',
        'high'
      );
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    if (isStrictEseStudent || settings.trackTabSwitches) {
      document.addEventListener('visibilitychange', handleVisibilityOrBlur);
      window.addEventListener('blur', handleVisibilityOrBlur);
    }
    if (isStrictEseStudent) {
      window.addEventListener('javalab-ese-shortcut-blocked', handleBlockedShortcutEvent);
    }

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('visibilitychange', handleVisibilityOrBlur);
      window.removeEventListener('blur', handleVisibilityOrBlur);
      window.removeEventListener('javalab-ese-shortcut-blocked', handleBlockedShortcutEvent);
    };
  }, [selectedEx, currentUser, settings, isStrictEseStudent]);

  const recordClipboardViolation = (type: 'PASTE' | 'COPY' | 'CUT', details: string, warning: string) => {
    const newVio: Violation = {
      id: 'VIO_LOC_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      timestamp: new Date().toLocaleTimeString(),
      studentEmail: currentUser.email,
      personalEmail: currentUser.personalEmail || getSavedPersonalEmail() || '',
      deviceId: currentUser.deviceId || getOrCreateDeviceId(),
      regNo: currentUser.regNo || 'STUDENT',
      studentName: currentUser.name,
      exerciseId: selectedEx?.id || 'EX_GENERAL',
      exerciseTitle: selectedEx?.title || 'General Exam',
      type,
      details,
      severity: 'high',
    };
    setLocalViolations((prev) => [newVio, ...prev]);
    setRecentViolationWarning(warning);
    setActiveConsoleTab('violations');
  };

  const handleCodePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (isCopyPasteBlocked) {
      e.preventDefault();
      const pastedData = e.clipboardData.getData('text');
      const snippet = pastedData.slice(0, 30).replace(/\n/g, ' ');
      recordClipboardViolation(
        'PASTE',
        `Clipboard paste intercepted (${pastedData.length} chars: "${snippet}...")`,
        'Paste Action Blocked: Direct code pasting is restricted during this assessment!'
      );
    }
  };

  const handleCodeCopy = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (isCopyPasteBlocked) {
      e.preventDefault();
      recordClipboardViolation(
        'COPY',
        'Attempted to copy code from exam editor',
        'Copy Action Blocked: Copying code is restricted during this assessment!'
      );
    }
  };

  const handleCodeCut = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (isCopyPasteBlocked) {
      e.preventDefault();
      recordClipboardViolation(
        'CUT',
        'Attempted to cut code from exam editor',
        'Cut Action Blocked: Cutting code is restricted during this assessment!'
      );
    }
  };

  const enterFullscreenLock = () => {
    setIsFocusLost(false);
    try {
      const docEl = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void> | void;
      };
      const req = docEl.requestFullscreen
        ? docEl.requestFullscreen()
        : docEl.webkitRequestFullscreen?.();
      if (req && typeof (req as Promise<void>).then === 'function') {
        (req as Promise<void>)
          .then(() => {
            try {
              const kb = (navigator as any).keyboard;
              if (kb?.lock) {
                kb.lock(['Escape', 'Tab', 'AltLeft', 'AltRight'])
                  .catch(() => kb.lock(['Escape', 'Tab']))
                  .catch(() => kb.lock(['Escape']))
                  .catch(() => {});
              }
            } catch {}
          })
          .catch(() => {});
      }
    } catch {}
  };

  const toggleFullscreen = () => {
    if (isStrictEseStudent) {
      if (!document.fullscreenElement) {
        enterFullscreenLock();
      }
      return;
    }
    if (!document.fullscreenElement) {
      enterFullscreenLock();
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }
  };

  const handleFinishAndExitExam = () => {
    isExitingEseRef.current = true;
    setIsExitingEse(true);
    try {
      (navigator as any).keyboard?.unlock?.();
    } catch {}
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {}
    onExitEseExam?.();
  };

  const handleRunPublic = async () => {
    if (selectedEx) {
      const { ok, savedAt } = writeStoredDraft(selectedEx.id, latestCodeRef.current);
      if (ok) {
        savedTimeByExRef.current = { ...savedTimeByExRef.current, [selectedEx.id]: savedAt };
        setSavedTimeByEx((prev) => ({ ...prev, [selectedEx.id]: savedAt }));
      }
    }

    if (useCustomInput) {
      setIsRunningPublic(true);
      setActiveConsoleTab('output');
      const res = await JavaRunnerService.execute(code, customInputText, '', {
        remoteUrl: settings.useBuiltinRunner ? undefined : settings.renderServiceUrl,
        apiSecret: settings.apiSecret,
        forceBuiltin: settings.useBuiltinRunner,
      });
      const outputMsg = res.isError ? res.log : res.actualOutput || res.log;
      setCustomOutputText(outputMsg);
      setConsoleIsError(Boolean(res.isError));
      if (selectedEx) {
        setResultsByEx((prev) => ({
          ...prev,
          [selectedEx.id]: {
            publicTestResult: prev[selectedEx.id]?.publicTestResult ?? publicTestResult,
            privateTestResult: prev[selectedEx.id]?.privateTestResult ?? privateTestResult,
            officialStatus: prev[selectedEx.id]?.officialStatus ?? officialStatus,
            consoleOutput: outputMsg,
            consoleIsError: Boolean(res.isError),
          },
        }));
      }
      setIsRunningPublic(false);
      return;
    }

    setIsRunningPublic(true);
    setActiveConsoleTab('tests');
    if (!selectedEx) {
      setIsRunningPublic(false);
      return;
    }

    const result = await JavaRunnerService.execute(code, selectedEx.publicInput, selectedEx.publicOutput, {
      remoteUrl: settings.useBuiltinRunner ? undefined : settings.renderServiceUrl,
      apiSecret: settings.apiSecret,
      forceBuiltin: settings.useBuiltinRunner,
    });
    const consoleMsg = result.isError ? result.log : result.actualOutput || result.log;
    setPublicTestResult(result);
    setCustomOutputText(consoleMsg);
    setConsoleIsError(Boolean(result.isError));
    setResultsByEx((prev) => ({
      ...prev,
      [selectedEx.id]: {
        publicTestResult: result,
        privateTestResult: prev[selectedEx.id]?.privateTestResult ?? null,
        officialStatus: prev[selectedEx.id]?.officialStatus ?? null,
        consoleOutput: consoleMsg,
        consoleIsError: Boolean(result.isError),
      },
    }));
    setIsRunningPublic(false);
  };

  const handleSubmitCode = async () => {
    if (!selectedEx) return;

    const { ok, savedAt } = writeStoredDraft(selectedEx.id, latestCodeRef.current);
    if (ok) {
      savedTimeByExRef.current = { ...savedTimeByExRef.current, [selectedEx.id]: savedAt };
      setSavedTimeByEx((prev) => ({ ...prev, [selectedEx.id]: savedAt }));
    }

    setIsSubmitting(true);
    setActiveConsoleTab('tests');

    const pubRes = await JavaRunnerService.execute(code, selectedEx.publicInput, selectedEx.publicOutput, {
      remoteUrl: settings.useBuiltinRunner ? undefined : settings.renderServiceUrl,
      apiSecret: settings.apiSecret,
      forceBuiltin: settings.useBuiltinRunner,
    });

    const privRes = await JavaRunnerService.execute(code, selectedEx.privateInput, selectedEx.privateOutput, {
      remoteUrl: settings.useBuiltinRunner ? undefined : settings.renderServiceUrl,
      apiSecret: settings.apiSecret,
      forceBuiltin: settings.useBuiltinRunner,
    });

    setPublicTestResult(pubRes);
    setPrivateTestResult(privRes);

    let status: Submission['status'] = 'FAILED';
    let score = 0;
    if (pubRes.passed && privRes.passed) {
      status = 'ALL TEST CASES PASSED';
      score = 100;
    } else if (pubRes.passed || privRes.passed) {
      status = 'PARTIAL PASS';
      score = 50;
    } else if (pubRes.isTimeout || privRes.isTimeout) {
      status = 'TIME LIMIT EXCEEDED';
      score = 0;
    } else if (pubRes.isError || privRes.isError) {
      status = 'COMPILATION ERROR';
      score = 0;
    }

    const consoleMsg = pubRes.isError ? pubRes.log : pubRes.actualOutput || pubRes.log;
    setOfficialStatus(status);
    setCustomOutputText(consoleMsg);
    setConsoleIsError(Boolean(pubRes.isError || privRes.isError));

    setResultsByEx((prev) => ({
      ...prev,
      [selectedEx.id]: {
        publicTestResult: pubRes,
        privateTestResult: privRes,
        officialStatus: status,
        consoleOutput: consoleMsg,
        consoleIsError: Boolean(pubRes.isError || privRes.isError),
      },
    }));

    const submissionPayload: Submission = {
      id: 'SUB_' + Date.now(),
      timestamp: new Date().toLocaleTimeString(),
      studentEmail: currentUser.email,
      personalEmail: currentUser.personalEmail || getSavedPersonalEmail() || '',
      deviceId: currentUser.deviceId || getOrCreateDeviceId(),
      multiStudentAlert: currentUser.multiStudentAlert || '',
      regNo: currentUser.regNo || '',
      studentName: currentUser.name,
      exerciseId: selectedEx.id,
      exerciseTitle: selectedEx.title,
      assessmentType: selectedEx.assessmentType || 'LAB',
      code,
      status,
      publicPassed: pubRes.passed,
      privatePassed: privRes.passed,
      publicLog: pubRes.log,
      privateLog: privRes.log,
      score,
    };

    onSubmitCode(submissionPayload, localViolations);
    setIsSubmitting(false);
  };

  const handleResetBoilerplate = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 3000);
      return;
    }
    const starter = getStarterCode(selectedEx);
    setCode(starter);
    setConfirmReset(false);
    if (selectedEx) {
      const exId = selectedEx.id;
      hasUserEditedRef.current[exId] = false;
      delete lastCloudCodeRef.current[exId];
      removeStoredDraft(exId);
      draftsByExRef.current = { ...draftsByExRef.current, [exId]: starter };
      setDraftsByEx(draftsByExRef.current);
      const nextTimes = { ...savedTimeByExRef.current };
      delete nextTimes[exId];
      savedTimeByExRef.current = nextTimes;
      setSavedTimeByEx(nextTimes);
      setCloudSyncedByEx((prev) => {
        const copy = { ...prev };
        delete copy[exId];
        return copy;
      });
      setSaveErrorMsg(null);
      if (settings.googleSheetsUrl && (currentUser.regNo || currentUser.email)) {
        SheetService.deleteDraft(settings.googleSheetsUrl, {
          studentEmail: currentUser.email || '',
          regNo: currentUser.regNo || '',
          exerciseId: exId,
        });
      }
      setResultsByEx((prev) => {
        const copy = { ...prev };
        delete copy[exId];
        return copy;
      });
      setPublicTestResult(null);
      setPrivateTestResult(null);
      setOfficialStatus(null);
      setCustomOutputText('');
      setConsoleIsError(false);
    }
  };

  const currentIndex = selectedEx ? exercises.findIndex((e) => e.id === selectedEx.id) : -1;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < exercises.length - 1;

  const handlePrevExercise = () => {
    if (hasPrev) {
      handleSelectExercise(exercises[currentIndex - 1]);
    }
  };

  const handleNextExercise = () => {
    if (hasNext) {
      handleSelectExercise(exercises[currentIndex + 1]);
    }
  };

  const currentSavedTime = selectedEx ? savedTimeByEx[selectedEx.id] : undefined;

  const hasPassedAnyTest = Boolean(
    officialStatus === 'ALL TEST CASES PASSED' ||
      publicTestResult?.passed ||
      privateTestResult?.passed ||
      exercises.some((ex) => {
        const r = resultsByEx[ex.id];
        return (
          r?.officialStatus === 'ALL TEST CASES PASSED' ||
          r?.publicTestResult?.passed ||
          r?.privateTestResult?.passed
        );
      })
  );
  const hasSubmittedExam = Boolean(officialStatus);
  const canExitEseExam = Boolean(isStrictEseStudent && (hasPassedAnyTest || hasSubmittedExam));
  const latestEseOutput =
    customOutputText ||
    publicTestResult?.actualOutput ||
    publicTestResult?.log ||
    privateTestResult?.log ||
    '';

  return (
    <div className="space-y-4">
      {/* Mandatory Full-Screen / Focus Blocker in ESE Mode */}
      {isStrictEseStudent && (!isFullscreen || isFocusLost) && !isExitingEse && (
        <div className="fixed inset-0 z-[100] bg-slate-950/95 backdrop-blur-md flex items-center justify-center p-6">
          <div className="bg-white border border-rose-300 rounded-2xl max-w-md w-full p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 border border-rose-200 flex items-center justify-center mx-auto text-rose-600">
              <Lock className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-black text-slate-900">
                {isFocusLost ? 'Exam Window Focus Interrupted' : 'Full-Screen Exam Required'}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {isFocusLost
                  ? 'Switching windows or tabs is logged during the exam. Click below to return to Full-Screen Exam.'
                  : 'Please enter Full-Screen mode to continue your exam.'}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={enterFullscreenLock}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md transition"
              >
                <Maximize2 className="w-4 h-4" />
                <span>{isFocusLost ? 'Return to Full-Screen Exam' : 'Enter Full-Screen Exam'}</span>
              </button>
              {canExitEseExam && onExitEseExam && (
                <button
                  type="button"
                  onClick={handleFinishAndExitExam}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md transition"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Exit Exam</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Proctoring HUD Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          <div
            className={`flex items-center gap-2 px-2.5 py-1 rounded-lg border text-xs font-semibold ${
              isStrictEseStudent
                ? 'bg-rose-50 border-rose-200 text-rose-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full animate-pulse ${
                isStrictEseStudent ? 'bg-rose-500' : 'bg-emerald-500'
              }`}
            ></span>
            {isStrictEseStudent ? 'ESE Exam Lock Active' : 'Proctoring Guard Active'}
          </div>
          <div className="text-xs text-slate-600 hidden sm:flex items-center gap-4">
            <span className="flex items-center gap-1.5">
              <span className="text-slate-400 font-mono">Candidate:</span>
              <span className="font-semibold text-slate-900">{currentUser.name}</span>
              {currentUser.regNo && <span className="text-indigo-600 font-mono text-[11px]">({currentUser.regNo})</span>}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            onClick={() => setActiveConsoleTab('violations')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition ${
              localViolations.length > 0
                ? 'bg-rose-50 text-rose-700 border border-rose-200 animate-pulse'
                : 'bg-slate-100 text-slate-600 border border-slate-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Violations Logged: {localViolations.length}</span>
          </div>

          {isStrictEseStudent ? (
            <>
              {isFullscreen ? (
                <div className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Full-Screen Locked</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={enterFullscreenLock}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white border border-rose-600 transition"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Re-Enter Full-Screen</span>
                </button>
              )}

              {canExitEseExam && onExitEseExam && (
                <button
                  type="button"
                  onClick={handleFinishAndExitExam}
                  className="flex items-center gap-1.5 px-3.5 py-1 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-600 shadow-xs transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Exit Exam</span>
                </button>
              )}
            </>
          ) : (
            <button
              onClick={toggleFullscreen}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition border ${
                isFullscreen
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
              }`}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{isFullscreen ? 'Exit Fullscreen' : 'Lock Fullscreen Exam'}</span>
            </button>
          )}
        </div>
      </div>

      {/* ESE Output & Exit Exam Banner once student passes test cases or submits exam */}
      {canExitEseExam && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-4 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-1.5 flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="text-xs font-black text-emerald-900 uppercase tracking-wide">
                {officialStatus === 'ALL TEST CASES PASSED'
                  ? 'Exam Test Cases Passed & Submitted'
                  : hasPassedAnyTest
                  ? 'Test Case Passed — Ready to Finish'
                  : `Exam Submitted (${officialStatus})`}
              </span>
            </div>
            {latestEseOutput && (
              <div className="bg-slate-900 text-emerald-300 rounded-xl p-3 font-mono text-[11px] max-h-32 overflow-y-auto border border-emerald-700/40">
                <div className="text-[10px] uppercase tracking-wider text-slate-400 font-sans mb-1">
                  Execution Output:
                </div>
                <pre className="whitespace-pre-wrap break-words">{latestEseOutput}</pre>
              </div>
            )}
          </div>
          {onExitEseExam && (
            <button
              type="button"
              onClick={handleFinishAndExitExam}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-2 shadow-md transition shrink-0"
            >
              <LogOut className="w-4 h-4" />
              <span>Finish &amp; Exit Exam</span>
            </button>
          )}
        </div>
      )}

      {recentViolationWarning && (
        <div className="bg-rose-50 border border-rose-300 text-rose-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between shadow-lg animate-bounce">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{recentViolationWarning}</span>
          </div>
          <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-rose-100 border border-rose-200 text-rose-800">
            Recorded in Violations Sheet
          </span>
        </div>
      )}

      {/* Main Grid: Left Exercise Selector & Description, Right IDE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Column: Exercises & Spec */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <FileCode className="w-4 h-4 text-indigo-600" />
                {isEseMode
                  ? `Assigned Exam ${exercises.length === 1 ? 'Question' : `Questions (${exercises.length})`}`
                  : `Scheduled Questions (${exercises.length})`}
              </h3>
              <button
                type="button"
                onClick={loadCloudDrafts}
                disabled={isSyncingCloudDrafts}
                className="text-[10px] font-semibold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 disabled:opacity-50"
                title="Load latest saved drafts from Google Sheet across devices"
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingCloudDrafts ? 'animate-spin' : ''}`} />
                <span>{isSyncingCloudDrafts ? 'Syncing Sheet...' : 'Sync Sheet Drafts'}</span>
              </button>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {exercises.length === 0 ? (
                <div className="text-center py-5 text-slate-400 text-xs">
                  No questions scheduled yet.
                </div>
              ) : (
                exercises.map((ex, idx) => {
                  const isSelected = selectedEx?.id === ex.id;
                  const exResult = resultsByEx[ex.id];
                  const hasDraft = Boolean(savedTimeByEx[ex.id]);
                  const isPassed = exResult?.officialStatus === 'ALL TEST CASES PASSED' || exResult?.publicTestResult?.passed;
                  return (
                    <button
                      key={ex.id}
                      onClick={() => handleSelectExercise(ex)}
                      className={`w-full text-left p-2.5 rounded-xl border transition flex items-center justify-between ${
                        isSelected
                          ? 'bg-indigo-50 border-indigo-400 text-indigo-950 font-bold shadow-xs'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      <div className="truncate mr-2">
                        <div className="text-xs font-bold truncate flex items-center gap-1.5">
                          <span className="text-[10px] font-mono text-indigo-600">Q{idx + 1}.</span>
                          <span className="truncate">{ex.title}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono flex items-center gap-2">
                          <span>{ex.id} · {ex.category}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isPassed ? (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                            PASS
                          </span>
                        ) : hasDraft ? (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 border border-indigo-200">
                            SAVED
                          </span>
                        ) : null}
                        <span
                          className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${
                            ex.difficulty === 'Easy'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : ex.difficulty === 'Medium'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {ex.difficulty}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {!selectedEx ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-2 shadow-xs">
              <FileCode className="w-8 h-8 text-slate-400 mx-auto" />
              <h4 className="text-sm font-bold text-slate-900">No Exercise Selected</h4>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="font-mono text-xs text-indigo-600 font-bold">{selectedEx.id}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-xs text-slate-500">{selectedEx.category}</span>
                </div>
                <h2 className="text-lg font-bold text-slate-900">{selectedEx.title}</h2>
              </div>
              <div className="text-xs text-slate-700 leading-relaxed whitespace-pre-line bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                {selectedEx.description}
              </div>
              {/* Sample Public Test Case */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <span className="flex items-center gap-1.5 text-emerald-700">
                    <Eye className="w-3.5 h-3.5" /> Sample Test Case (Public)
                  </span>
                </div>
                <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 font-mono text-xs space-y-2">
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase block font-sans">Input:</span>
                    <pre className="text-slate-800 text-[11px] whitespace-pre-wrap">{selectedEx.publicInput}</pre>
                  </div>
                  <div className="border-t border-slate-200 pt-2">
                    <span className="text-[10px] text-slate-500 uppercase block font-sans">Expected Output:</span>
                    <pre className="text-emerald-700 font-bold text-[11px] whitespace-pre-wrap">{selectedEx.publicOutput}</pre>
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-slate-500 flex items-center justify-between pt-2 border-t border-slate-200">
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3 text-slate-400" /> Closes:
                </span>
                <span className="font-mono text-slate-700">
                  {new Date(selectedEx.closeTime).toLocaleDateString()} {new Date(selectedEx.closeTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Code Editor & Console */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col">
            {/* Program Toggle & Switcher Bar (hidden in ESE Mode so only mapped questions show without a program dropdown) */}
            {!isEseMode && exercises.length > 0 && (
              <div className="bg-slate-100/80 px-4 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider shrink-0">
                    Program:
                  </span>
                  <select
                    value={selectedEx?.id || ''}
                    onChange={(e) => {
                      const next = exercises.find((ex) => ex.id === e.target.value);
                      if (next) handleSelectExercise(next);
                    }}
                    className="bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500 max-w-xs truncate"
                  >
                    {exercises.map((ex, idx) => (
                      <option key={ex.id} value={ex.id}>
                        Q{idx + 1}: {ex.title} ({ex.id}){savedTimeByEx[ex.id] ? ' [Saved]' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handlePrevExercise}
                    disabled={!hasPrev}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <span className="text-[11px] font-mono font-semibold text-slate-600 px-2">
                    {currentIndex >= 0 ? `${currentIndex + 1} / ${exercises.length}` : `0 / ${exercises.length}`}
                  </span>
                  <button
                    type="button"
                    onClick={handleNextExercise}
                    disabled={!hasNext}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 transition"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Editor Toolbar */}
            <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-mono font-semibold text-slate-800 flex items-center gap-1.5">
                  <FileCode className="w-4 h-4 text-orange-500" />
                  Main.java
                </span>
                <span className="text-[10px] text-slate-500 font-mono">JDK 17 Compatible</span>
                {currentSavedTime && (
                  <span className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md font-medium flex items-center gap-1">
                    <Cloud className="w-3 h-3" />
                    <span>
                      {selectedEx && cloudSyncedByEx[selectedEx.id]
                        ? `Sheet Saved ${cloudSyncedByEx[selectedEx.id]}`
                        : `Saved ${currentSavedTime}`}
                    </span>
                  </span>
                )}
                {saveErrorMsg && (
                  <span className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md font-medium">
                    {saveErrorMsg}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleManualSaveDraft}
                  disabled={!selectedEx || isSavingDraft}
                  className={`px-2.5 py-1 text-xs rounded-lg font-semibold transition border flex items-center gap-1 disabled:opacity-60 ${
                    justSaved === 'cloud'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                      : justSaved === 'local'
                      ? 'bg-amber-50 text-amber-800 border-amber-300'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                  title="Save current code draft to Google Sheet so you can resume from any college or home computer"
                >
                  {isSavingDraft ? (
                    <RefreshCw className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                  ) : justSaved ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Save className="w-3.5 h-3.5 text-indigo-600" />
                  )}
                  <span>
                    {isSavingDraft
                      ? 'Saving...'
                      : justSaved === 'cloud'
                      ? 'Saved to Sheet!'
                      : justSaved === 'local'
                      ? 'Saved Locally'
                      : 'Save Draft'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setUseCustomInput(!useCustomInput)}
                  className={`px-2.5 py-1 text-xs rounded-lg font-medium transition border ${
                    useCustomInput
                      ? 'bg-amber-50 text-amber-800 border-amber-300 font-semibold'
                      : 'bg-white text-slate-600 border-slate-300 hover:text-slate-900'
                  }`}
                >
                  Custom Input: {useCustomInput ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={handleResetBoilerplate}
                  className={`px-2.5 py-1 text-xs rounded-lg transition flex items-center gap-1 border ${
                    confirmReset
                      ? 'bg-rose-50 text-rose-700 border-rose-300 font-semibold'
                      : 'text-slate-600 border-transparent hover:text-slate-900 hover:bg-slate-200/60'
                  }`}
                  title="Reset code to starter boilerplate"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{confirmReset ? 'Confirm Reset?' : 'Reset'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleRunPublic}
                  disabled={isRunningPublic || isSubmitting}
                  className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 border border-slate-300 transition shadow-xs disabled:opacity-50"
                >
                  <Play className={`w-3.5 h-3.5 text-emerald-600 ${isRunningPublic ? 'animate-spin' : ''}`} />
                  <span>{isRunningPublic ? 'Running...' : 'Run Public Tests'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSubmitCode}
                  disabled={isSubmitting || isRunningPublic}
                  className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition disabled:opacity-50"
                >
                  <Send className={`w-3.5 h-3.5 ${isSubmitting ? 'animate-pulse' : ''}`} />
                  <span>{isSubmitting ? 'Evaluating...' : 'Submit Code'}</span>
                </button>
              </div>
            </div>

            <div className="relative bg-slate-50/50 font-mono text-xs">
              <textarea
                value={code}
                onChange={(e) => handleCodeChange(e.target.value)}
                onPaste={handleCodePaste}
                onCopy={handleCodeCopy}
                onCut={handleCodeCut}
                rows={16}
                spellCheck={false}
                placeholder="public class Main { public static void main(String[] args) { ... } }"
                className="w-full bg-slate-50/30 focus:bg-white text-slate-900 p-4 font-mono text-xs leading-relaxed focus:outline-none resize-y selection:bg-indigo-600 selection:text-white border-none transition"
                style={{ tabSize: 4 }}
              />
            </div>

            {useCustomInput && (
              <div className="border-t border-slate-200 bg-amber-50/40 p-3 space-y-2">
                <div className="text-[11px] font-bold text-amber-800 uppercase tracking-wider">
                  Custom Standard Input (System.in):
                </div>
                <textarea
                  rows={2}
                  value={customInputText}
                  onChange={(e) => setCustomInputText(e.target.value)}
                  placeholder="Enter custom input values to feed into Scanner..."
                  className="w-full bg-white border border-amber-200 rounded-lg p-2 font-mono text-xs text-slate-900 focus:outline-none"
                />
              </div>
            )}
          </div>

          {/* Test Execution & Output Results Console */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="bg-slate-50 px-4 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setActiveConsoleTab('tests')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                    activeConsoleTab === 'tests'
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Test Cases Evaluation</span>
                </button>
                <button
                  onClick={() => setActiveConsoleTab('output')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                    activeConsoleTab === 'output'
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Execution Console</span>
                </button>
                <button
                  onClick={() => setActiveConsoleTab('violations')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                    activeConsoleTab === 'violations'
                      ? 'bg-rose-100 text-rose-800 border border-rose-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-600" />
                  <span>Proctoring Audit ({localViolations.length})</span>
                </button>
              </div>
              {officialStatus && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500">Official Result:</span>
                  <span
                    className={`text-xs font-black px-2.5 py-0.5 rounded-md ${
                      officialStatus === 'ALL TEST CASES PASSED'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : officialStatus === 'PARTIAL PASS'
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    {officialStatus}
                  </span>
                </div>
              )}
            </div>

            {/* Tab 1: Test Cases */}
            {activeConsoleTab === 'tests' && (
              <div className="p-4 space-y-3">
                {!publicTestResult && !privateTestResult ? (
                  <div className="text-center py-6 text-slate-400 text-xs">
                    Click <strong className="text-slate-700">"Run Public Tests"</strong> to test sample cases, or <strong className="text-slate-700">"Submit Code"</strong> to evaluate all test cases.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {publicTestResult && (
                      <div
                        className={`p-3.5 rounded-xl border ${
                          publicTestResult.passed
                            ? 'bg-emerald-50/70 border-emerald-200'
                            : 'bg-rose-50/70 border-rose-200'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                            {publicTestResult.passed ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            ) : (
                              <XCircle className="w-4 h-4 text-rose-600" />
                            )}
                            Public Test Case #1
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                              publicTestResult.passed
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {publicTestResult.passed
                              ? 'PASSED'
                              : publicTestResult.isTimeout
                              ? 'TIMEOUT'
                              : publicTestResult.isError
                              ? 'ERROR'
                              : 'FAILED'}
                          </span>
                        </div>
                        <div className="space-y-2 text-[11px] font-mono">
                          {(publicTestResult.isError || (!publicTestResult.passed && !publicTestResult.actualOutput && publicTestResult.log)) && (
                            <div className="bg-slate-900 text-rose-300 rounded-lg p-2.5 border border-rose-300 overflow-x-auto">
                              <div className="text-[10px] uppercase tracking-wider text-rose-400 font-sans font-bold mb-1">
                                Compilation / Runtime Error Details:
                              </div>
                              <pre className="whitespace-pre-wrap break-words leading-relaxed">{publicTestResult.log}</pre>
                            </div>
                          )}
                          <div>
                            <span className="text-[10px] text-slate-500 uppercase font-sans block mb-0.5">Expected Output:</span>
                            <pre className="bg-white/80 border border-slate-200 rounded-lg p-2 text-slate-900 font-semibold whitespace-pre-wrap break-words">
                              {publicTestResult.expectedOutput || '(Empty)'}
                            </pre>
                          </div>
                          {(!publicTestResult.isError || publicTestResult.actualOutput) && (
                            <div>
                              <span className="text-[10px] text-slate-500 uppercase font-sans block mb-0.5">Your Output:</span>
                              <pre
                                className={`bg-white/80 border rounded-lg p-2 font-semibold whitespace-pre-wrap break-words ${
                                  publicTestResult.passed
                                    ? 'border-emerald-200 text-emerald-700'
                                    : 'border-rose-200 text-rose-700'
                                }`}
                              >
                                {publicTestResult.actualOutput ? publicTestResult.actualOutput : '(No output printed)'}
                              </pre>
                            </div>
                          )}
                          {publicTestResult.executionTimeMs !== undefined && (
                            <div className="text-[10px] text-slate-500 font-sans">
                              Execution time: {publicTestResult.executionTimeMs} ms
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                    {privateTestResult && (
                      <div
                        className={`p-3.5 rounded-xl border ${
                          privateTestResult.passed
                            ? 'bg-emerald-50/70 border-emerald-200'
                            : 'bg-rose-50/70 border-rose-200'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                            {privateTestResult.passed ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            ) : (
                              <XCircle className="w-4 h-4 text-rose-600" />
                            )}
                            Hidden Grading Test Case #2
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                              privateTestResult.passed
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {privateTestResult.passed
                              ? 'PASSED'
                              : privateTestResult.isTimeout
                              ? 'TIMEOUT'
                              : privateTestResult.isError
                              ? 'ERROR'
                              : 'FAILED'}
                          </span>
                        </div>
                        <div className="space-y-2 text-[11px] font-mono">
                          <div className="text-slate-600">
                            Hidden Evaluation Result:{' '}
                            <span className={privateTestResult.passed ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                              {privateTestResult.passed
                                ? 'All constraints satisfied'
                                : privateTestResult.isTimeout
                                ? 'Time limit exceeded'
                                : privateTestResult.isError
                                ? 'Compilation / Runtime Error'
                                : 'Output mismatch'}
                            </span>
                          </div>
                          {privateTestResult.isError && privateTestResult.log && (
                            <div className="bg-slate-900 text-rose-300 rounded-lg p-2.5 border border-rose-300 overflow-x-auto">
                              <pre className="whitespace-pre-wrap break-words leading-relaxed">{privateTestResult.log}</pre>
                            </div>
                          )}
                          <div className="text-[10px] text-slate-500 font-sans">
                            Private inputs remain hidden to ensure grading integrity.
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Console Output */}
            {activeConsoleTab === 'output' && (
              <div className={`p-4 bg-slate-900 font-mono text-xs min-h-28 ${consoleIsError ? 'text-rose-300' : 'text-emerald-400'}`}>
                {customOutputText ? (
                  <pre className="whitespace-pre-wrap break-words">{customOutputText}</pre>
                ) : (
                  <div className="text-slate-500">
                    Console output or compiler errors will appear here after running your code.
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Local Proctoring Violations */}
            {activeConsoleTab === 'violations' && (
              <div className="p-4 space-y-2">
                <div className="text-xs font-bold text-slate-700 flex items-center justify-between">
                  <span>Proctoring Incidents Logged This Session:</span>
                  <span className="text-[11px] text-slate-500">
                    Will be synced to Google Sheet upon submission
                  </span>
                </div>
                {localViolations.length === 0 ? (
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                    <span>Clean session! No clipboard paste or fullscreen exits recorded.</span>
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                    {localViolations.map((v) => (
                      <div
                        key={v.id}
                        className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex items-center justify-between"
                      >
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                          <span className="font-semibold text-rose-700 font-mono">[{v.type}]</span>
                          <span className="text-slate-700">{v.details}</span>
                        </div>
                        <span className="text-[10px] text-slate-500 font-mono">{v.timestamp}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

