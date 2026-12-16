import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Bell,
  Check,
  CheckCircle2,
  Crown,
  Edit2,
  Gamepad2,
  Layers,
  Loader2,
  PauseCircle,
  PlayCircle,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { StaffMember, StaffPermissions, User } from '../types';
import { useBranding } from '../context/BrandingContext';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_UID,
  isOwnerAdminIdentity,
} from '../lib/adminAccess';

interface AdminStaffTabProps {
  users: User[];
}

const DEFAULT_PERMISSIONS: StaffPermissions = {
  viewDashboard: true,
  manageMatches: true,
  manageUsers: false,
  manageWithdrawals: false,
  manageNotifications: false,
  manageContent: false,
};

const ALL_PERMISSIONS: StaffPermissions = {
  viewDashboard: true,
  manageMatches: true,
  manageUsers: true,
  manageWithdrawals: true,
  manageNotifications: true,
  manageContent: true,
};

const ROLE_PRESETS: {
  id: string;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  permissions: StaffPermissions;
}[] = [
  {
    id: 'match_host',
    label: 'Match Host',
    subtitle: 'Tournaments & room alerts',
    icon: Trophy,
    permissions: {
      viewDashboard: true,
      manageMatches: true,
      manageUsers: false,
      manageWithdrawals: false,
      manageNotifications: true,
      manageContent: false,
    },
  },
  {
    id: 'payout_staff',
    label: 'Payout & Finance Staff',
    subtitle: 'Withdrawals & player checks',
    icon: Wallet,
    permissions: {
      viewDashboard: true,
      manageMatches: false,
      manageUsers: true,
      manageWithdrawals: true,
      manageNotifications: false,
      manageContent: false,
    },
  },
  {
    id: 'moderator',
    label: 'Senior Moderator',
    subtitle: 'Full staff team operations',
    icon: Crown,
    permissions: { ...ALL_PERMISSIONS },
  },
  {
    id: 'content_manager',
    label: 'Content & Banner Manager',
    subtitle: 'Games, modes, banners & rules',
    icon: Layers,
    permissions: {
      viewDashboard: true,
      manageMatches: false,
      manageUsers: false,
      manageWithdrawals: false,
      manageNotifications: true,
      manageContent: true,
    },
  },
];

const PERMISSION_ITEMS: {
  key: keyof StaffPermissions;
  label: string;
  shortLabel: string;
  description: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}[] = [
  {
    key: 'viewDashboard',
    label: 'Overview Stats',
    shortLabel: 'Overview',
    description: 'View match & player activity counters inside Staff Panel',
    icon: BarChart3,
  },
  {
    key: 'manageMatches',
    label: 'Matches & Results',
    shortLabel: 'Matches',
    description: 'Create/edit matches, publish Room ID & Password, declare results',
    icon: Gamepad2,
  },
  {
    key: 'manageUsers',
    label: 'Player Moderation',
    shortLabel: 'Players',
    description: 'View player profiles, adjust wallet deposit, lock/unlock accounts',
    icon: Users,
  },
  {
    key: 'manageWithdrawals',
    label: 'Withdrawals & Ledger',
    shortLabel: 'Payouts',
    description: 'Approve payouts or reject & refund pending withdrawal requests',
    icon: Wallet,
  },
  {
    key: 'manageNotifications',
    label: 'Broadcast & Room Alerts',
    shortLabel: 'Alerts',
    description: 'Send push notifications & in-app alerts to users or matches',
    icon: Bell,
  },
  {
    key: 'manageContent',
    label: 'Games, Modes & Banners',
    shortLabel: 'Content',
    description: 'Manage games, modes, banners, fair-play rules, and gift cards',
    icon: Layers,
  },
];

function getInitials(name: string): string {
  const parts = String(name || 'S')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (parts[0] || 'S').slice(0, 2).toUpperCase();
}

export default function AdminStaffTab({ users }: AdminStaffTabProps) {
  const { adminAccess } = useBranding();
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);

  // Directory Search & Filter
  const [rosterSearch, setRosterSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused'>('all');

  // Assign / Edit Drawer State
  const [editorOpen, setEditorOpen] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [selectedCandidate, setSelectedCandidate] = useState<User | null>(null);
  const [editingStaffUid, setEditingStaffUid] = useState<string | null>(null);
  const [roleLabel, setRoleLabel] = useState('Match Host');
  const [permissions, setPermissions] = useState<StaffPermissions>({ ...DEFAULT_PERMISSIONS });
  const [saving, setSaving] = useState(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<StaffMember | null>(null);

  const editorRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'staff'),
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() as any;
          return {
            id: d.id,
            uid: data.uid || d.id,
            username: data.username || 'Staff Member',
            email: data.email || '',
            roleLabel: data.roleLabel || 'Staff',
            isActive: data.isActive !== false,
            permissions: {
              ...DEFAULT_PERMISSIONS,
              ...(data.permissions || {}),
            },
            addedBy: data.addedBy,
            addedByEmail: data.addedByEmail,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
          } as StaffMember;
        });
        list.sort((a, b) => {
          if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
          return a.username.localeCompare(b.username);
        });
        setStaffList(list);
        setLoading(false);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'staff');
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const staffUidSet = useMemo(() => new Set(staffList.map((s) => s.uid)), [staffList]);

  const eligibleUsers = useMemo(() => {
    return users.filter((u) => {
      if (!u.id) return false;
      if (
        isOwnerAdminIdentity({
          uid: u.id,
          email: u.email,
          emailVerified: true,
          adminAccess,
        }) ||
        u.isAdmin
      ) {
        return false;
      }
      return true;
    });
  }, [users, adminAccess]);

  const candidateSuggestions = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) {
      return eligibleUsers.filter((u) => !staffUidSet.has(u.id!)).slice(0, 5);
    }
    return eligibleUsers
      .filter(
        (u) =>
          (u.username || '').toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q) ||
          (u.phone || '').toLowerCase().includes(q) ||
          (u.id || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [eligibleUsers, staffUidSet, userSearch]);

  const filteredStaff = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return staffList.filter((m) => {
      if (statusFilter === 'active' && !m.isActive) return false;
      if (statusFilter === 'paused' && m.isActive) return false;
      if (!q) return true;
      return (
        m.username.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.roleLabel.toLowerCase().includes(q) ||
        m.uid.toLowerCase().includes(q)
      );
    });
  }, [staffList, rosterSearch, statusFilter]);

  const activeCount = useMemo(() => staffList.filter((s) => s.isActive).length, [staffList]);
  const pausedCount = staffList.length - activeCount;
  const enabledPermCount = useMemo(
    () => Object.values(permissions).filter(Boolean).length,
    [permissions]
  );

  const applyPreset = (presetId: string) => {
    const preset = ROLE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setRoleLabel(preset.label);
    setPermissions({ ...preset.permissions });
  };

  const handleTogglePermission = (key: keyof StaffPermissions) => {
    setPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const resetForm = (closeDrawer = true) => {
    setSelectedCandidate(null);
    setEditingStaffUid(null);
    setUserSearch('');
    setRoleLabel('Match Host');
    setPermissions({ ...DEFAULT_PERMISSIONS });
    if (closeDrawer) setEditorOpen(false);
  };

  const openAssignDrawer = () => {
    setFeedback(null);
    resetForm(false);
    setEditorOpen(true);
    setTimeout(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const startEditStaff = (member: StaffMember) => {
    setFeedback(null);
    setEditingStaffUid(member.uid);
    setSelectedCandidate({
      id: member.uid,
      username: member.username,
      email: member.email,
      phone: '',
      wallet: { deposit: 0, winnings: 0, bonus: 0 },
      isKycVerified: false,
      stats: { matchesPlayed: 0, totalWins: 0, totalKills: 0, totalWinnings: 0 },
    });
    setRoleLabel(member.roleLabel || 'Staff');
    setPermissions({
      ...DEFAULT_PERMISSIONS,
      ...(member.permissions || {}),
    });
    setEditorOpen(true);
    setTimeout(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const targetUid = editingStaffUid || selectedCandidate?.id;
    if (!targetUid || !selectedCandidate) {
      setFeedback({ type: 'error', text: 'Select a registered player first.' });
      return;
    }

    const cleanRole = roleLabel.trim().slice(0, 60);
    if (!cleanRole) {
      setFeedback({ type: 'error', text: 'Enter a role title for this staff member.' });
      return;
    }

    const hasAnyPermission = Object.values(permissions).some(Boolean);
    if (!hasAnyPermission) {
      setFeedback({ type: 'error', text: 'Turn on at least one section permission.' });
      return;
    }

    setSaving(true);
    try {
      const existing = staffList.find((s) => s.uid === targetUid);
      await setDoc(
        doc(db, 'staff', targetUid),
        {
          uid: targetUid,
          username: selectedCandidate.username || existing?.username || 'Staff Member',
          email: selectedCandidate.email || existing?.email || '',
          roleLabel: cleanRole,
          isActive: existing ? existing.isActive : true,
          permissions,
          addedBy: auth.currentUser?.uid || adminAccess.primaryAdminUid || BOOTSTRAP_ADMIN_UID,
          addedByEmail: auth.currentUser?.email || adminAccess.primaryAdminEmail || BOOTSTRAP_ADMIN_EMAIL,
          updatedAt: serverTimestamp(),
          ...(existing?.createdAt ? {} : { createdAt: serverTimestamp() }),
        },
        { merge: true }
      );

      setFeedback({
        type: 'success',
        text: existing
          ? `Updated ${selectedCandidate.username} (${cleanRole}).`
          : `${selectedCandidate.username} assigned as ${cleanRole}.`,
      });
      resetForm(true);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to save staff permissions.',
      });
      handleFirestoreError(err, OperationType.WRITE, `staff/${targetUid}`);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (member: StaffMember) => {
    if (busyUid) return;
    setBusyUid(member.uid);
    setFeedback(null);
    try {
      await updateDoc(doc(db, 'staff', member.uid), {
        isActive: !member.isActive,
        updatedAt: serverTimestamp(),
      });
      setFeedback({
        type: 'success',
        text: `${member.username} access is now ${!member.isActive ? 'Active' : 'Paused'}.`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to update staff status.',
      });
      handleFirestoreError(err, OperationType.UPDATE, `staff/${member.uid}`);
    } finally {
      setBusyUid(null);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget || busyUid) return;
    setBusyUid(revokeTarget.uid);
    setFeedback(null);
    try {
      await deleteDoc(doc(db, 'staff', revokeTarget.uid));
      if (editingStaffUid === revokeTarget.uid) {
        resetForm(true);
      }
      setFeedback({
        type: 'success',
        text: `Staff access removed for ${revokeTarget.username}.`,
      });
      setRevokeTarget(null);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to revoke staff access.',
      });
      handleFirestoreError(err, OperationType.DELETE, `staff/${revokeTarget.uid}`);
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & KPI Overview */}
      <div className="p-5 rounded-3xl bg-neutral-900 border border-neutral-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-purple-600/15 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0">
              <ShieldCheck size={22} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-black uppercase tracking-tight text-white">
                Staff &amp; Role Management
              </h3>
              <p className="text-[11px] text-neutral-400 mt-0.5">
                Delegate match hosting, payouts, and alerts without exposing Admin Settings
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => (editorOpen ? resetForm(true) : openAssignDrawer())}
            className={`min-h-[44px] px-4 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
              editorOpen
                ? 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700'
                : 'bg-purple-600 hover:bg-purple-500 text-white shadow-lg shadow-purple-600/25'
            }`}
          >
            {editorOpen ? <X size={15} /> : <UserPlus size={15} />}
            <span>{editorOpen ? 'Close Editor' : 'Assign Staff'}</span>
          </button>
        </div>

        {/* Metrics Grid */}
        <div className="grid grid-cols-3 gap-2.5 pt-1">
          <div className="p-3 rounded-2xl bg-black/70 border border-neutral-800">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">Total Team</p>
            <p className="text-lg font-black text-white tabular-nums mt-0.5">{staffList.length}</p>
          </div>
          <div className="p-3 rounded-2xl bg-black/70 border border-neutral-800">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">Active</p>
            <p className="text-lg font-black text-emerald-400 tabular-nums mt-0.5">{activeCount}</p>
          </div>
          <div className="p-3 rounded-2xl bg-black/70 border border-neutral-800">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">Paused</p>
            <p className="text-lg font-black text-amber-400 tabular-nums mt-0.5">{pausedCount}</p>
          </div>
        </div>
      </div>

      {/* Inline Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center gap-2.5 ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
              : 'bg-red-500/10 border-red-500/35 text-red-300'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 size={16} className="shrink-0" />
          ) : (
            <AlertCircle size={16} className="shrink-0" />
          )}
          <span className="flex-1">{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss notification"
            className="text-neutral-400 hover:text-white p-1"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Assign / Edit Staff Configuration Drawer */}
      {editorOpen && (
        <form
          ref={editorRef}
          onSubmit={handleSaveStaff}
          className="p-5 rounded-3xl bg-neutral-900 border border-purple-500/40 space-y-5"
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-800">
            <div>
              <h4 className="text-sm font-black uppercase tracking-tight text-white flex items-center gap-2">
                <UserPlus size={16} className="text-purple-400" />
                {editingStaffUid ? 'Update Staff Permissions' : 'Add New Staff Member'}
              </h4>
              <p className="text-[11px] text-neutral-400 mt-0.5">
                {editingStaffUid
                  ? `Editing access rules for ${selectedCandidate?.username}`
                  : 'Choose a registered player, pick a preset or customize permissions'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => resetForm(true)}
              className="min-h-[36px] px-3 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-xs font-bold text-neutral-300"
            >
              Cancel
            </button>
          </div>

          {/* Step 1: Select Registered Player */}
          {!editingStaffUid && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase tracking-wider text-neutral-300">
                  1. Select Registered Player
                </label>
                {selectedCandidate && (
                  <button
                    type="button"
                    onClick={() => setSelectedCandidate(null)}
                    className="text-[11px] font-semibold text-amber-400 hover:text-amber-300"
                  >
                    Change Player
                  </button>
                )}
              </div>

              {selectedCandidate ? (
                <div className="p-3.5 rounded-2xl bg-black border border-purple-500/40 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-purple-600/20 border border-purple-500/40 flex items-center justify-center text-xs font-black text-purple-300 shrink-0">
                    {getInitials(selectedCandidate.username)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-white truncate">{selectedCandidate.username}</p>
                    <p className="text-[11px] text-neutral-400 truncate">
                      {selectedCandidate.email || 'No email'} · {selectedCandidate.id}
                    </p>
                  </div>
                  <UserCheck size={17} className="text-emerald-400 shrink-0" />
                </div>
              ) : (
                <>
                  <div className="relative">
                    <Search
                      size={15}
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-500 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Search player by username, email, phone, or UID..."
                      className="w-full h-11 rounded-xl bg-black border border-neutral-800 focus:border-purple-500 pl-10 pr-4 text-xs font-medium text-white placeholder:text-neutral-500 outline-none"
                    />
                  </div>

                  {candidateSuggestions.length > 0 ? (
                    <div className="rounded-2xl bg-black border border-neutral-800 divide-y divide-neutral-800/80 max-h-56 overflow-y-auto">
                      <div className="px-3.5 py-2 text-[10px] font-bold uppercase tracking-wider text-neutral-500 bg-neutral-950">
                        {userSearch.trim() ? 'Matching Players' : 'Quick Select Registered Players'}
                      </div>
                      {candidateSuggestions.map((candidate) => {
                        const alreadyStaff = staffUidSet.has(candidate.id!);
                        return (
                          <button
                            key={candidate.id}
                            type="button"
                            onClick={() => {
                              if (alreadyStaff) {
                                const existing = staffList.find((s) => s.uid === candidate.id);
                                if (existing) startEditStaff(existing);
                              } else {
                                setSelectedCandidate(candidate);
                                setUserSearch('');
                              }
                            }}
                            className="w-full px-3.5 py-2.5 flex items-center gap-3 text-left hover:bg-neutral-900 transition-colors"
                          >
                            <div className="w-8 h-8 rounded-lg bg-neutral-900 border border-neutral-800 flex items-center justify-center text-[11px] font-bold text-neutral-300 shrink-0">
                              {getInitials(candidate.username)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-white truncate">
                                {candidate.username || 'Player'}
                              </p>
                              <p className="text-[10px] text-neutral-400 truncate">
                                {candidate.email || candidate.phone || candidate.id}
                              </p>
                            </div>
                            <span className="text-[11px] font-bold text-purple-300 shrink-0">
                              {alreadyStaff ? 'Edit Role' : 'Select'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-neutral-500 px-1">
                      No matching registered players found for &quot;{userSearch}&quot;.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {/* Step 2: Role Presets & Custom Title */}
          <div className="space-y-2.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-neutral-300 block">
              {editingStaffUid ? '1. Role Preset & Title' : '2. Role Preset & Title'}
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {ROLE_PRESETS.map((preset) => {
                const Icon = preset.icon;
                const active = roleLabel === preset.label;
                const count = Object.values(preset.permissions).filter(Boolean).length;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset.id)}
                    className={`p-3 rounded-2xl border text-left transition-all flex items-start gap-2.5 ${
                      active
                        ? 'bg-purple-600/15 border-purple-500 text-white'
                        : 'bg-black border-neutral-800 text-neutral-300 hover:border-neutral-700'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                        active
                          ? 'bg-purple-500 text-white'
                          : 'bg-neutral-900 border border-neutral-800 text-neutral-400'
                      }`}
                    >
                      <Icon size={15} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <p className="text-xs font-bold truncate">{preset.label}</p>
                        <span className="text-[10px] font-mono tabular-nums text-neutral-400 shrink-0">
                          {count}/6
                        </span>
                      </div>
                      <p className="text-[10px] text-neutral-400 truncate mt-0.5">{preset.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <input
              type="text"
              value={roleLabel}
              onChange={(e) => setRoleLabel(e.target.value)}
              maxLength={60}
              placeholder="Custom Role Title (e.g. Tournament Referee)"
              className="w-full h-11 rounded-xl bg-black border border-neutral-800 focus:border-purple-500 px-3.5 text-xs font-semibold text-white outline-none"
            />
          </div>

          {/* Step 3: Granular Toggle Switches */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-bold uppercase tracking-wider text-neutral-300">
                {editingStaffUid ? '2. Allowed Sections' : '3. Allowed Sections'} ({enabledPermCount}/6)
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPermissions({ ...ALL_PERMISSIONS })}
                  className="text-[11px] font-semibold text-purple-300 hover:text-purple-200"
                >
                  Select All
                </button>
                <span className="text-neutral-700" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => setPermissions({ ...DEFAULT_PERMISSIONS })}
                  className="text-[11px] font-semibold text-neutral-400 hover:text-white"
                >
                  Minimal
                </button>
              </div>
            </div>

            <div className="rounded-2xl bg-black border border-neutral-800 divide-y divide-neutral-800/90 overflow-hidden">
              {PERMISSION_ITEMS.map((item) => {
                const enabled = permissions[item.key];
                const Icon = item.icon;
                return (
                  <div
                    key={item.key}
                    onClick={() => handleTogglePermission(item.key)}
                    className="flex items-center justify-between gap-3 px-3.5 py-3 cursor-pointer hover:bg-neutral-900/55 transition-colors min-h-[56px]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                          enabled
                            ? 'bg-purple-600/20 border-purple-500/40 text-purple-300'
                            : 'bg-neutral-900 border-neutral-800 text-neutral-500'
                        }`}
                      >
                        <Icon size={15} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white">{item.label}</p>
                        <p className="text-[10px] text-neutral-400 leading-snug">{item.description}</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      aria-label={item.label}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTogglePermission(item.key);
                      }}
                      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                        enabled ? 'bg-purple-600' : 'bg-neutral-800 border border-neutral-700'
                      }`}
                    >
                      <span
                        className={`block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                          enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>

            <p className="text-[10px] text-neutral-500 leading-relaxed px-1">
              Owner-only settings (Payment Gateways, App Branding, Admin Credentials, IP Security, Referral Config, WebView Converter &amp; Staff Management) stay permanently hidden from all staff accounts.
            </p>
          </div>

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => resetForm(true)}
              className="min-h-[46px] px-4 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-xs font-bold text-neutral-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || (!selectedCandidate && !editingStaffUid)}
              className="flex-1 min-h-[46px] rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-colors"
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
              <span>{editingStaffUid ? 'Save Staff Permissions' : 'Save & Grant Staff Access'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Staff Team Directory */}
      <div className="p-5 rounded-3xl bg-neutral-900 border border-neutral-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users size={16} className="text-purple-400" />
            <h4 className="text-xs font-black uppercase tracking-wider text-white">
              Staff Team Directory ({filteredStaff.length})
            </h4>
          </div>

          {/* Segmented Filter */}
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black border border-neutral-800 self-start sm:self-auto">
            {(
              [
                { id: 'all', label: `All (${staffList.length})` },
                { id: 'active', label: `Active (${activeCount})` },
                { id: 'paused', label: `Paused (${pausedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-neutral-800 text-white'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search Input */}
        {staffList.length > 0 && (
          <div className="relative">
            <Search
              size={15}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-500 pointer-events-none"
            />
            <input
              type="text"
              value={rosterSearch}
              onChange={(e) => setRosterSearch(e.target.value)}
              placeholder="Filter staff by name, role title, or email..."
              className="w-full h-10 rounded-xl bg-black border border-neutral-800 focus:border-purple-500 pl-10 pr-4 text-xs text-white placeholder:text-neutral-500 outline-none"
            />
          </div>
        )}

        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-neutral-400">
            <Loader2 size={16} className="animate-spin text-purple-400" />
            <span>Loading staff accounts...</span>
          </div>
        ) : staffList.length === 0 ? (
          <div className="py-10 px-4 rounded-2xl bg-black border border-dashed border-neutral-800 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-neutral-900 border border-neutral-800 flex items-center justify-center mx-auto text-neutral-500">
              <Shield size={22} />
            </div>
            <div className="space-y-1 max-w-xs mx-auto">
              <p className="text-sm font-bold text-white">No Staff Members Yet</p>
              <p className="text-[11px] text-neutral-400 leading-relaxed">
                Assign trusted players as Match Hosts, Payout Reviewers, or Moderators with section-level access control.
              </p>
            </div>
            <button
              type="button"
              onClick={openAssignDrawer}
              className="min-h-[42px] px-5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-black uppercase tracking-wider inline-flex items-center gap-2"
            >
              <UserPlus size={15} />
              Assign First Staff Member
            </button>
          </div>
        ) : filteredStaff.length === 0 ? (
          <div className="py-8 px-4 rounded-2xl bg-black border border-neutral-800 text-center space-y-2">
            <p className="text-xs font-bold text-neutral-300">No Staff Match Your Filter</p>
            <button
              type="button"
              onClick={() => {
                setRosterSearch('');
                setStatusFilter('all');
              }}
              className="text-xs font-semibold text-purple-400 hover:text-purple-300"
            >
              Reset Filter
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredStaff.map((member) => {
              const busy = busyUid === member.uid;
              return (
                <div
                  key={member.uid}
                  className={`p-4 rounded-2xl bg-black border space-y-3 transition-colors ${
                    member.isActive ? 'border-neutral-800' : 'border-amber-500/25 opacity-90'
                  }`}
                >
                  {/* Top Identity Row */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center text-xs font-black shrink-0 border ${
                          member.isActive
                            ? 'bg-purple-600/20 border-purple-500/35 text-purple-200'
                            : 'bg-neutral-900 border-neutral-800 text-neutral-500'
                        }`}
                      >
                        {getInitials(member.username)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                          <span className="font-bold text-white truncate">{member.username}</span>
                          <span className="text-neutral-600" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-semibold text-purple-300">{member.roleLabel}</span>
                          <span className="text-neutral-600" aria-hidden="true">
                            ·
                          </span>
                          <span
                            className={`font-semibold ${
                              member.isActive ? 'text-emerald-400' : 'text-amber-400'
                            }`}
                          >
                            {member.isActive ? 'Active' : 'Paused'}
                          </span>
                        </div>
                        <p className="text-[11px] text-neutral-400 truncate mt-0.5">
                          {member.email || member.uid}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Capability Summary Grid */}
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pt-1">
                    {PERMISSION_ITEMS.map((perm) => {
                      const hasPerm = Boolean(member.permissions?.[perm.key]);
                      return (
                        <div
                          key={perm.key}
                          className={`px-2 py-1.5 rounded-lg border text-[10px] font-semibold flex items-center gap-1 truncate ${
                            hasPerm
                              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                              : 'bg-neutral-950 border-neutral-900 text-neutral-600'
                          }`}
                        >
                          {hasPerm ? (
                            <Check size={10} className="shrink-0 text-emerald-400" />
                          ) : (
                            <X size={10} className="shrink-0 text-neutral-700" />
                          )}
                          <span className="truncate">{perm.shortLabel}</span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Clear Action Bar (44px accessible targets) */}
                  <div className="flex items-center gap-2 pt-2 border-t border-neutral-900">
                    <button
                      type="button"
                      onClick={() => startEditStaff(member)}
                      disabled={busy}
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs font-bold text-neutral-200 flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Edit2 size={13} />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleActive(member)}
                      disabled={busy}
                      className={`flex-1 min-h-[40px] px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                        member.isActive
                          ? 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/30 text-amber-300'
                          : 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                      }`}
                    >
                      {member.isActive ? <PauseCircle size={13} /> : <PlayCircle size={13} />}
                      <span>{member.isActive ? 'Pause' : 'Activate'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setRevokeTarget(member)}
                      disabled={busy}
                      className="min-h-[40px] px-3.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-xs font-bold text-red-400 flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Trash2 size={13} />
                      <span>Revoke</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Revoke Confirmation Modal */}
      {revokeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setRevokeTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-neutral-900 border border-red-500/30 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h4 className="text-sm font-black uppercase text-white">Revoke Staff Access?</h4>
              <p className="text-xs text-neutral-400 leading-relaxed">
                Remove {revokeTarget.username} ({revokeTarget.roleLabel}) from the Staff Panel?
                Their regular player account and wallet remain unaffected.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                className="flex-1 min-h-[44px] rounded-xl bg-neutral-800 hover:bg-neutral-700 text-xs font-bold text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRevoke}
                disabled={Boolean(busyUid)}
                className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {busyUid ? 'Removing...' : 'Revoke Access'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
