import { useState, useEffect, useMemo, type FormEvent } from "react";
import type { User, AuditLog, MMSDepartment, MMSItemCategory, StaffRegistrationRole } from "../types";
import { CampusDatabase } from "../services/api";
import { UniversityTopBar, AcademicFooter } from "./UniversityHeader";
import { SmartClearancePortal } from "./SmartClearancePortal";
import { SmartCampusFacilities } from "./SmartCampusFacilities";
import { SmartCampusAlerts } from "./SmartCampusAlerts";
import CampusMediaBroadcast from "./CampusMediaBroadcast";
import { SmartCampusHardwareHub } from "./SmartCampusHardwareHub"; // 👈 ADDED
import { DormitoryManagement } from "../pages/Dormitory";
import {
  Users,
  List,
  Activity,
  ShieldCheck,
  Cpu,
  Radio,
  Video,
  X,
  Search,
  Plus,
  RefreshCw,
  Check,
  TrendingUp,
  Server,
  Database,
  Zap,
  Shield,
  UserPlus,
  Power,
  AlertCircle,
  Clock,
  HardDrive,
  Wifi,
  Home,
  Cctv, // 👈 ADDED
  Boxes, // 👈 ADDED
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

// 👈 ADDED "hardware" and "inventory"
type Tab = "users" | "staff" | "audit" | "health" | "facilities" | "dormitory" | "alerts" | "clearance" | "media" | "hardware" | "inventory";

const STAFF_ROLE_OPTIONS: { value: StaffRegistrationRole; label: string }[] = [
  { value: "INSTRUCTOR", label: "Instructor" },
  { value: "TEACHER", label: "Teacher" },
  { value: "REGISTRAR", label: "Registrar" },
  { value: "DEPARTMENT_HEAD", label: "Department Head" },
  { value: "IT_ADMIN", label: "IT System Administrator" },
  { value: "ADMIN", label: "System Administrator" },
  { value: "DEAN", label: "College Dean" },
  { value: "AUDITOR", label: "Auditor" },
  { value: "LIBRARY_STAFF", label: "Library Staff" },
  { value: "FINANCE_OFFICER", label: "Finance Officer" },
  { value: "MATERIAL_MANAGER", label: "Material Manager" },
  { value: "STOREKEEPER", label: "Storekeeper" },
  { value: "PROCUREMENT_FINANCE", label: "Procurement & Finance" },
  { value: "SAFETY_OFFICER", label: "Safety Officer" },
  { value: "SECURITY_GUARD", label: "Security Guard" },
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const formatApiError = (error: unknown): string => {
  const response = isRecord(error) ? error.response : undefined;
  const data = isRecord(response) ? response.data : undefined;
  if (isRecord(data)) {
    return Object.entries(data)
      .map(([field, detail]) => {
        const messages = Array.isArray(detail) ? detail.join(" ") : typeof detail === "string" ? detail : JSON.stringify(detail);
        return `${field}: ${messages}`;
      })
      .join("\n");
  }
  if (isRecord(error) && typeof error.message === "string") return error.message;
  return "Unknown error";
};

export function AdminDashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
  const canManageStaff = user.role === "IT_ADMIN" || user.role === "ADMIN";
  const [activeTab, setActiveTab] = useState<Tab>(canManageStaff ? "staff" : "users");
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [staffUsers, setStaffUsers] = useState<User[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  // 👈 ADDED INVENTORY STATE
  const [inventoryItems, setInventoryItems] = useState<any[]>([]);
  const [mmsDepartments, setMmsDepartments] = useState<MMSDepartment[]>([]);
  const [mmsCategories, setMmsCategories] = useState<MMSItemCategory[]>([]);
  const [newDepartment, setNewDepartment] = useState({ code: "", name: "", dashboardTitle: "", isShared: false, categories: [] as number[] });
  const [newCategory, setNewCategory] = useState({
    code: "", name: "", requiresChemicalControls: false, requiresAssetControls: false,
    requiresExpiryTracking: false, requiresBatchTracking: false,
    requiresStorageCondition: false, requiresSpecification: false,
  });
  const [unitCategoryEditorId, setUnitCategoryEditorId] = useState("");
  const [unitCategoryEditorValues, setUnitCategoryEditorValues] = useState<number[]>([]);
  const [mmsAssignment, setMmsAssignment] = useState({ userId: "", role: "STOREKEEPER", unitId: "", categoryIds: [] as number[] });

  // New user form
  const [newUserFullName, setNewUserFullName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserRole, setNewUserRole] = useState<any>("STUDENT");
  const [creatingUser, setCreatingUser] = useState(false);
  const [staffFullName, setStaffFullName] = useState("");
  const [staffUsername, setStaffUsername] = useState("");
  const [staffEmail, setStaffEmail] = useState("");
  const [staffTemporaryPassword, setStaffTemporaryPassword] = useState("");
  const [staffRole, setStaffRole] = useState<StaffRegistrationRole>("INSTRUCTOR");
  const [staffUnitId, setStaffUnitId] = useState("");
  const [staffCategoryIds, setStaffCategoryIds] = useState<number[]>([]);
  const [staffCredential, setStaffCredential] = useState<{ username: string; password?: string } | null>(null);
  const [staffDepartment, setStaffDepartment] = useState("");
  const [staffIsActiveRegistrar, setStaffIsActiveRegistrar] = useState(false);
  const [creatingStaff, setCreatingStaff] = useState(false);

  // Search
  const [userSearch, setUserSearch] = useState("");
  const [auditSearch, setAuditSearch] = useState("");

  const handleRegisterStaff = async () => {
    if (!staffUsername.trim()) {
      alert("Username is required.");
      return;
    }

    setCreatingStaff(true);
    setStaffCredential(null);
    try {
      const created = await CampusDatabase.registerStaff({
        fullName: staffFullName.trim(),
        username: staffUsername.trim(),
        email: staffEmail.trim(),
        password: staffTemporaryPassword,
        role: staffRole,
        department: staffDepartment.trim(),
        isActiveRegistrar: staffRole === "REGISTRAR" && staffIsActiveRegistrar,
        mmsUnitId: staffUnitId ? Number(staffUnitId) : null,
        mmsAllowedCategoryIds: staffCategoryIds,
      });
      setStaffCredential({ username: created.username, password: created.generatedPassword });
      setStaffFullName("");
      setStaffUsername("");
      setStaffEmail("");
      setStaffTemporaryPassword("");
      setStaffDepartment("");
      setStaffUnitId("");
      setStaffCategoryIds([]);
      setStaffIsActiveRegistrar(false);
      await loadData();
    } catch (error: unknown) {
      console.error("Failed to register staff:", error);
      alert("Failed to register staff:\n" + formatApiError(error));
    } finally {
      setCreatingStaff(false);
    }
  };

  const toggleActiveRegistrar = async (staff: User) => {
    try {
      const updated = await CampusDatabase.setActiveRegistrar(
        staff.id,
        !staff.isActiveRegistrar,
      );
      setStaffUsers((current) => current.map((item) => item.id === staff.id ? updated : item));
    } catch (error: any) {
      console.error("Failed to update active Registrar:", error);
      const detail = error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error";
      alert("Failed to update active Registrar: " + detail);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const [usersData, logsData, invData, departmentData, categoryData, staffData] = await Promise.all([
        CampusDatabase.getUsers().catch(() => []),
        CampusDatabase.getAuditLogs().catch(() => []),
        user.role === "IT_ADMIN"
          ? Promise.resolve([])
          : Promise.resolve(CampusDatabase.getInventoryItems()), // 👈 ADDED INVENTORY FETCH
        CampusDatabase.getMMSDepartments().catch(() => []),
        CampusDatabase.getMMSItemCategories().catch(() => []),
        canManageStaff ? CampusDatabase.getRegisteredStaff() : Promise.resolve([]),
      ]);

      setUsers(Array.isArray(usersData) ? usersData : []);
      setStaffUsers(Array.isArray(staffData) ? staffData : []);
      setAuditLogs(Array.isArray(logsData) ? logsData : []);
      setInventoryItems(invData || []); // 👈 SET INVENTORY
      setMmsDepartments(Array.isArray(departmentData) ? departmentData : []);
      setMmsCategories(Array.isArray(categoryData) ? categoryData : []);
    } catch (error) {
      console.error("Failed to load admin data:", error);
    } finally {
      setLoading(false);
    }
  };

  const createMMSDepartment = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await CampusDatabase.addMMSDepartment({ ...newDepartment, code: newDepartment.code.trim().toUpperCase(), isActive: true });
      setNewDepartment({ code: "", name: "", dashboardTitle: "", isShared: false, categories: [] });
      await loadData();
    } catch (error: any) {
      alert(error?.response?.data ? JSON.stringify(error.response.data) : "Failed to register department.");
    }
  };

  const createMMSCategory = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await CampusDatabase.addMMSItemCategory({ ...newCategory, code: newCategory.code.trim().toUpperCase(), isActive: true });
      setNewCategory({
        code: "", name: "", requiresChemicalControls: false, requiresAssetControls: false,
        requiresExpiryTracking: false, requiresBatchTracking: false,
        requiresStorageCondition: false, requiresSpecification: false,
      });
      await loadData();
    } catch (error: any) {
      alert(error?.response?.data ? JSON.stringify(error.response.data) : "Failed to register item category.");
    }
  };

  const toggleMMSDepartment = async (department: MMSDepartment) => {
    try {
      await CampusDatabase.updateMMSDepartment(department.id, { isActive: !department.isActive });
      await loadData();
    } catch (error: any) {
      alert(error?.response?.data ? JSON.stringify(error.response.data) : "Failed to update department status.");
    }
  };

  const toggleMMSCategory = async (category: MMSItemCategory) => {
    try {
      await CampusDatabase.updateMMSItemCategory(category.id, { isActive: !category.isActive });
      await loadData();
    } catch (error: any) {
      alert(error?.response?.data ? JSON.stringify(error.response.data) : "Failed to update category status.");
    }
  };

  const saveUnitCategories = async () => {
    if (!unitCategoryEditorId) return;
    try {
      await CampusDatabase.updateMMSDepartment(Number(unitCategoryEditorId), { categories: unitCategoryEditorValues });
      await loadData();
    } catch (error: any) {
      alert(error?.response?.data ? JSON.stringify(error.response.data) : "Failed to update operational unit categories.");
    }
  };

  const assignMMSUser = async (event: FormEvent) => {
    event.preventDefault();
    const assignedUser = users.find((entry) => entry.id === mmsAssignment.userId);
    if (!assignedUser || !mmsAssignment.unitId) return;
    try {
      await CampusDatabase.patchUser(assignedUser.id, {
        role: mmsAssignment.role,
        mmsUnit: Number(mmsAssignment.unitId),
        mmsAllowedCategories: mmsAssignment.categoryIds,
      });
      await loadData();
      alert(`Assigned ${assignedUser.fullName} to the selected MMS operational unit.`);
    } catch (error: any) {
      alert(error?.response?.data ? JSON.stringify(error.response.data) : "Failed to assign MMS user.");
    }
  };

  const selectedUnit = mmsDepartments.find((department) => department.id === Number(mmsAssignment.unitId));
  const staffSelectedUnit = mmsDepartments.find((department) => department.id === Number(staffUnitId));

  const handleAddUser = async () => {
    if (!newUserFullName || !newUserEmail) {
      alert("Please fill in all user profile details.");
      return;
    }

    setCreatingUser(true);

    const payload: any = {
      username: newUserEmail.split("@")[0],
      email: newUserEmail,
      full_name: newUserFullName,
      role: newUserRole,
      is_active: true,
      password: "password",
    };

    if (newUserRole === "STUDENT") {
      payload.student_id = "MAU140" + Math.floor(Math.random() * 9000 + 1000);
    }
    if (newUserRole === "INSTRUCTOR") {
      payload.instructor_id = "INST" + Math.floor(Math.random() * 900 + 100);
    }

    try {
      const created: any = await CampusDatabase.addUser(payload);

      const newUserObj: User = created?.id
        ? created
        : {
            id: "U_NEW_" + Date.now(),
            username: payload.username,
            fullName: newUserFullName,
            email: newUserEmail,
            role: newUserRole,
            isActive: true,
            studentId: payload.student_id,
            instructorId: payload.instructor_id,
            avatarUrl: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150",
          };

      setUsers((prev) => [...prev, newUserObj]);

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "ADMIN",
        "Create User Account",
        "User",
        String(newUserObj.id),
        `Provisioned new user account: ${newUserFullName} with role ${newUserRole}`
      );

      alert(`Successfully created user: ${newUserFullName}`);
      setNewUserFullName("");
      setNewUserEmail("");
      await loadData();
    } catch (error: any) {
      console.error("Failed to create user:", error);
      const detail = error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error";
      alert("Failed to create user: " + detail);
    } finally {
      setCreatingUser(false);
    }
  };

  const toggleUserStatus = async (userId: string) => {
    const target = users.find((u) => u.id === userId);
    if (!target) return;

    try {
      const numericId = String(userId).replace(/^U_/, "");
      await CampusDatabase.patchUser(numericId, {
        is_active: !target.isActive,
      });

      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, isActive: !u.isActive } : u))
      );

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "ADMIN",
        target.isActive ? "Disable User" : "Enable User",
        "User",
        userId,
        `${target.isActive ? "Disabled" : "Enabled"} account: ${target.fullName}`
      );
    } catch (error: any) {
      console.error("Failed to toggle user status:", error);
      const detail = error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error";
      alert("Failed to update user status: " + detail);
    }
  };

  // ---------- DERIVED STATS ----------
  const stats = useMemo(() => {
    const active = users.filter((u) => u.isActive).length;
    const disabled = users.length - active;
    const byRole: Record<string, number> = {};
    users.forEach((u) => {
      byRole[u.role] = (byRole[u.role] ?? 0) + 1;
    });
    return { total: users.length, active, disabled, byRole };
  }, [users]);

  const filteredUsers = users.filter(
    (u) =>
      u.fullName.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.email.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.role.toLowerCase().includes(userSearch.toLowerCase())
  );

  const filteredAuditLogs = auditLogs.filter(
    (log) =>
      log.userName?.toLowerCase().includes(auditSearch.toLowerCase()) ||
      log.action?.toLowerCase().includes(auditSearch.toLowerCase()) ||
      log.description?.toLowerCase().includes(auditSearch.toLowerCase())
  );

  // 👈 ADDED "hardware" and "inventory" to navItems
  const navItems: { id: Tab; label: string; shortLabel: string; Icon: typeof Users }[] = [
    { id: "users", label: "User Directory", shortLabel: "Users", Icon: Users },
    { id: "audit", label: "Audit Trail Ledger", shortLabel: "Audit", Icon: List },
    { id: "health", label: "Telemetry & Health", shortLabel: "Telemetry", Icon: Activity },
    { id: "clearance", label: "Clearance Overseer", shortLabel: "Clearance", Icon: ShieldCheck },
    { id: "facilities", label: "Campus Facilities", shortLabel: "Facilities", Icon: Cpu },
    { id: "inventory", label: "Store & Inventory", shortLabel: "Inventory", Icon: Boxes }, // 👈 NEW
    { id: "hardware", label: "IoT & Hardware Hub", shortLabel: "Hardware", Icon: Cctv }, // 👈 NEW
    { id: "alerts", label: "Broadcast Alerts", shortLabel: "Alerts", Icon: Radio },
    { id: "media", label: "Video & Media Screen", shortLabel: "Media", Icon: Video },
  ];
  if (canManageStaff) {
    navItems.unshift({ id: "staff", label: "IT Team / User Management", shortLabel: "IT Team", Icon: UserPlus });
  }

  const goToTab = (id: string) => {
    setActiveTab(id as Tab);
    setIsMobileNavOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans" id="admin_dashboard_main">
      <UniversityTopBar
        user={user}
        onLogout={onLogout}
        portalTitle="Central ICT & System Administration Directorate"
        portalSubtitle="Infrastructure Security, RBAC Provisioning & Server Telemetry"
        badgeText="SYSTEMS ADMIN"
        badgeType="admin"
        onToggleMobileNav={() => setIsMobileNavOpen((prev) => !prev)}
        isMobileNavOpen={isMobileNavOpen}
      />

      {/* MOBILE DRAWER */}
      <AnimatePresence>
        {isMobileNavOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileNavOpen(false)}
              className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            />
            <motion.div
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", damping: 26, stiffness: 280 }}
              className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-[#071526] text-slate-300 shadow-2xl flex flex-col border-r border-slate-800 overflow-hidden"
            >
              <div className="p-4 border-b border-slate-800/80 flex items-center justify-between bg-slate-950/60">
                <div className="flex items-center space-x-2.5">
                  <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-purple-300 font-bold">
                    {user.fullName.charAt(0)}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white truncate">{user.fullName}</h4>
                    <p className="text-[10px] font-mono text-amber-400 font-bold">SYSTEMS ADMIN</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileNavOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
                  aria-label="Close menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <nav className="p-3 flex-1 overflow-y-auto space-y-1">
                <div className="pb-1 px-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    ICT Administration
                  </span>
                </div>
                {navItems.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    onClick={() => goToTab(id)}
                    className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs font-medium transition ${
                      activeTab === id
                        ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                        : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${id === "alerts" ? "text-red-400" : "text-amber-400"}`} />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>

              <div className="p-3 border-t border-slate-800/80 bg-slate-950/60 text-xs font-mono text-slate-400">
                <p>Admin Root: <span className="text-amber-400">ICT-MAU-01</span></p>
                <p className="text-[10px] text-slate-500 pt-1 border-t border-slate-800/50">
                  SSL Mode: TLS 1.3 Strict
                </p>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MOBILE QUICK-NAV */}
      <div className="md:hidden sticky top-[48px] sm:top-[57px] z-30 bg-[#071526] border-b border-slate-800/90 px-2 py-1.5 overflow-x-auto flex items-center space-x-1.5 shadow-md shrink-0 scrollbar-none">
        {navItems.map(({ id, shortLabel, Icon }) => (
          <button
            key={id}
            onClick={() => setActiveTab(id)}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition shrink-0 active:scale-95 ${
              activeTab === id
                ? "bg-primary text-white border border-amber-400/40 shadow-xs"
                : "bg-slate-900/60 text-slate-300 hover:bg-slate-800 border border-slate-800"
            }`}
          >
            <Icon className={`w-3.5 h-3.5 ${activeTab === id ? "text-amber-300" : "text-amber-400/80"}`} />
            <span>{shortLabel}</span>
          </button>
        ))}
      </div>

      <div className="flex-1 flex min-w-0">
        {/* DESKTOP SIDEBAR */}
        <aside className="hidden md:flex md:w-64 bg-[#071526] text-slate-300 flex-col border-r border-slate-800/80 shrink-0">
          <div className="p-4 border-b border-slate-800/80 bg-slate-950/40 flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-purple-500 to-pink-600 flex items-center justify-center text-white font-bold text-sm shadow-md">
              {user.fullName.charAt(0)}
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-white truncate">{user.fullName}</h4>
              <p className="text-[10px] font-mono text-amber-400 font-bold">SYSTEMS ADMIN</p>
            </div>
          </div>

          <nav className="p-3.5 flex-1 space-y-1">
            <div className="pb-1 px-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                ICT Administration
              </span>
            </div>
            {navItems.slice(0, 3).map(({ id, label, Icon }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition ${
                  activeTab === id
                    ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                }`}
              >
                <Icon className="w-4 h-4 text-amber-400" />
                <span>{label}</span>
              </button>
            ))}

            <div className="pt-3 pb-1 px-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Smart Operations
              </span>
            </div>
            {navItems.slice(3).map(({ id, label, Icon }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition ${
                  activeTab === id
                    ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                }`}
              >
                <Icon className={`w-4 h-4 ${id === "alerts" ? "text-red-400" : "text-amber-400"}`} />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          <div className="p-4 border-t border-slate-800/80 bg-slate-950/60 text-xs font-mono text-slate-400 space-y-1">
            <p>Admin Root: <span className="text-amber-400">ICT-MAU-01</span></p>
            <p>SSL Mode: TLS 1.3 Strict</p>
            <p className="text-[10px] text-slate-500 pt-1 border-t border-slate-800/50">
              Uptime: 99.98%
            </p>
          </div>
        </aside>

        {/* MAIN */}
        <main className="flex-1 overflow-y-auto min-w-0">
          {/* HERO */}
          <div className="relative overflow-hidden bg-gradient-to-br from-[#071526] via-[#0b2136] to-[#0d2942]">
            <div className="absolute -top-40 -left-40 w-[500px] h-[500px] bg-purple-500/20 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -top-20 right-0 w-[400px] h-[400px] bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />

            <div className="relative px-4 sm:px-6 md:px-8 pt-8 pb-20">
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6 }}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-6"
              >
                <div className="space-y-3">
                  <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 backdrop-blur-sm text-[11px] font-mono font-bold text-amber-300 tracking-wider">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span>ALL SYSTEMS NOMINAL • UPTIME 99.98%</span>
                  </div>
                  <h1 className="text-3xl sm:text-4xl lg:text-5xl font-display font-black text-white tracking-tight leading-tight">
                    Admin Command Center
                  </h1>
                  <p className="text-slate-300/90 text-sm max-w-2xl leading-relaxed">
                    Full control over user provisioning, audit trails, infrastructure telemetry,
                    and campus-wide services — everything admins need, in one console.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {canManageStaff && (
                    <motion.button
                      type="button"
                      onClick={() => setActiveTab("staff")}
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.97 }}
                      className="self-start inline-flex items-center space-x-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-xs font-bold text-white shadow-lg transition hover:bg-indigo-400"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>Create Staff Account</span>
                    </motion.button>
                  )}
                  <motion.button
                    type="button"
                    onClick={() => void loadData()}
                    disabled={loading}
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.97 }}
                    className="self-start inline-flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 backdrop-blur-md text-white text-xs font-bold transition disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
                    <span>{loading ? "Syncing…" : "Sync Data"}</span>
                  </motion.button>
                </div>
              </motion.div>
            </div>

            <div className="absolute bottom-0 left-0 right-0 h-16 bg-slate-50 rounded-t-[3rem]" />
          </div>

          {/* FLOATING STAT CARDS */}
          <div className="px-4 sm:px-6 md:px-8 -mt-16 relative z-10">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard
                icon={Users}
                label="Total Accounts"
                value={String(stats.total)}
                sub={`${Object.keys(stats.byRole).length} roles in use`}
                accent="from-blue-500 to-indigo-600"
                delay={0.05}
              />
              <StatCard
                icon={Check}
                label="Active Users"
                value={String(stats.active)}
                sub="Currently enabled"
                accent="from-emerald-500 to-teal-600"
                delay={0.1}
              />
              <StatCard
                icon={Power}
                label="Disabled"
                value={String(stats.disabled)}
                sub="Suspended accounts"
                accent="from-amber-500 to-orange-600"
                delay={0.15}
              />
              <StatCard
                icon={List}
                label="Audit Events"
                value={String(auditLogs.length)}
                sub="Total log entries"
                accent="from-violet-500 to-purple-600"
                delay={0.2}
              />
            </div>
          </div>

          <div className="px-4 sm:px-6 md:px-8 py-8 space-y-8">
            <AnimatePresence mode="wait">
              {activeTab === "staff" && canManageStaff && (
                <motion.div
                  key="staff-registration"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                  className="grid grid-cols-1 gap-6 lg:grid-cols-3"
                >
                  <form
                    onSubmit={(event) => { event.preventDefault(); void handleRegisterStaff(); }}
                    className="h-fit space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
                  >
                    <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white">
                        <UserPlus className="h-5 w-5" />
                      </div>
                      <div>
                        <h2 className="font-display font-bold text-slate-900">Register Staff</h2>
                        <p className="text-xs text-slate-500">Create staff accounts and optionally scope them to an MMS unit.</p>
                      </div>
                    </div>
                    <label className="block text-xs font-semibold text-slate-600">
                      Full Name
                      <input value={staffFullName} onChange={(e) => setStaffFullName(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-200 p-3 text-sm" autoComplete="name" />
                    </label>
                    <label className="block text-xs font-semibold text-slate-600">
                      Username
                      <input required value={staffUsername} onChange={(e) => setStaffUsername(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-200 p-3 font-mono text-sm" autoComplete="off" />
                    </label>
                    <label className="block text-xs font-semibold text-slate-600">
                      Email
                      <input type="email" value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-200 p-3 text-sm" autoComplete="email" />
                    </label>
                    <label className="block text-xs font-semibold text-slate-600">
                      Password <span className="font-normal text-slate-400">(leave blank to generate one)</span>
                      <input type="password" value={staffTemporaryPassword}
                        onChange={(e) => setStaffTemporaryPassword(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-200 p-3 text-sm"
                        autoComplete="new-password" />
                    </label>
                    <label className="block text-xs font-semibold text-slate-600">
                      Role
                      <select value={staffRole}
                        onChange={(e) => {
                          const role = e.target.value as StaffRegistrationRole;
                          setStaffRole(role);
                          if (role !== "REGISTRAR") setStaffIsActiveRegistrar(false);
                        }}
                        className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm">
                        {STAFF_ROLE_OPTIONS.map(({ value, label }) => (
                          <option key={value} value={value}>{label} ({value})</option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs font-semibold text-slate-600">
                      Department <span className="font-normal text-slate-400">(optional)</span>
                      <input value={staffDepartment} onChange={(e) => setStaffDepartment(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-200 p-3 text-sm" />
                    </label>
                    <label className="block text-xs font-semibold text-slate-600">
                      MMS Operational Unit <span className="font-normal text-slate-400">(optional)</span>
                      <select value={staffUnitId} onChange={(e) => {
                        setStaffUnitId(e.target.value);
                        setStaffCategoryIds([]);
                      }} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm">
                        <option value="">No unit assignment</option>
                        {mmsDepartments.filter((unit) => unit.isActive).map((unit) => (
                          <option key={unit.id} value={unit.id}>{unit.name} ({unit.code})</option>
                        ))}
                      </select>
                    </label>
                    {staffUnitId && (
                      <label className="block text-xs font-semibold text-slate-600">
                        Allowed MMS Categories <span className="font-normal text-slate-400">(optional; blank allows all unit categories)</span>
                        <select multiple value={staffCategoryIds.map(String)} onChange={(e) => setStaffCategoryIds(
                          Array.from(e.target.selectedOptions, (option) => Number(option.value)),
                        )} className="mt-1.5 min-h-24 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm">
                          {mmsCategories.filter((category) =>
                            category.isActive && staffSelectedUnit?.categories.includes(category.id),
                          ).map((category) => (
                            <option key={category.id} value={category.id}>{category.name}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    {staffRole === "REGISTRAR" && (
                      <label className="flex items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-xs font-semibold text-emerald-900">
                        <input type="checkbox" checked={staffIsActiveRegistrar}
                          onChange={(e) => setStaffIsActiveRegistrar(e.target.checked)}
                          className="h-4 w-4 accent-emerald-700" />
                        Designate as active Registrar
                      </label>
                    )}
                    <button type="submit" disabled={creatingStaff}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary to-indigo-600 py-3 text-sm font-bold text-white disabled:opacity-50">
                      {creatingStaff ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                      {creatingStaff ? "Creating…" : "Create Staff Account"}
                    </button>
                  </form>

                  {staffCredential && (
                    <aside className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-950 lg:col-span-3" role="status">
                      <h3 className="font-bold">Account created for {staffCredential.username}</h3>
                      {staffCredential.password ? (
                        <>
                          <p className="mt-1">This generated password is shown once. Copy it now and share it securely.</p>
                          <p className="mt-3 break-all rounded-lg border border-emerald-200 bg-white p-3 font-mono select-all">
                            {staffCredential.password}
                          </p>
                        </>
                      ) : (
                        <p className="mt-1">The account was created using the password you entered.</p>
                      )}
                    </aside>
                  )}

                  <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                      <div>
                        <h2 className="font-display font-bold text-slate-900">Staff Directory</h2>
                        <p className="text-xs text-slate-500">{staffUsers.length} staff accounts</p>
                      </div>
                      <button type="button" onClick={() => void loadData()}
                        className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700">
                        <RefreshCw className="h-3.5 w-3.5" /> Refresh
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {staffUsers.map((staff) => (
                        <article key={staff.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                          <div>
                            <h3 className="font-semibold text-slate-900">{staff.fullName}</h3>
                            <p className="text-xs text-slate-500">{staff.username} · {staff.email}</p>
                            <p className="mt-1 text-xs text-slate-500">
                              {staff.role.replaceAll("_", " ")} · {staff.department || "No department"}
                              {staff.mmsUnitName ? ` · MMS: ${staff.mmsUnitName}` : ""}
                            </p>
                          </div>
                          {staff.role === "REGISTRAR" && (
                            <div className="flex items-center gap-2">
                              <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase ${
                                staff.isActiveRegistrar ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                              }`}>
                                {staff.isActiveRegistrar ? "Active Registrar" : "Registrar"}
                              </span>
                              <button type="button" onClick={() => void toggleActiveRegistrar(staff)}
                                className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                                  staff.isActiveRegistrar
                                    ? "border border-red-200 text-red-700 hover:bg-red-50"
                                    : "bg-emerald-700 text-white hover:bg-emerald-800"
                                }`}>
                                {staff.isActiveRegistrar ? "Remove designation" : "Set active"}
                              </button>
                            </div>
                          )}
                        </article>
                      ))}
                      {staffUsers.length === 0 && (
                        <p className="py-10 text-center text-sm text-slate-500">No staff accounts registered yet.</p>
                      )}
                    </div>
                  </section>
                </motion.div>
              )}

              {/* ==================== USERS ==================== */}
              {activeTab === "users" && (
                <motion.div
                  key="users"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                  className="grid grid-cols-1 lg:grid-cols-3 gap-6"
                >
                  {/* Provision form */}
                  <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5 h-fit">
                    <div className="flex items-center space-x-3 border-b border-slate-100 pb-4">
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-md">
                        <UserPlus className="w-5 h-5 text-white" />
                      </div>
                      <div>
                        <h3 className="font-display font-bold text-slate-900">
                          Provision New Account
                        </h3>
                        <p className="text-[11px] text-slate-500 font-mono">
                          Create a new university user
                        </p>
                      </div>
                    </div>

                    <div className="space-y-4 text-xs">
                      <div>
                        <label className="block text-slate-600 font-semibold mb-1.5">
                          Full Name
                        </label>
                        <input
                          type="text"
                          className="w-full border border-slate-200 rounded-xl p-3 font-semibold focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
                          placeholder="e.g. Martha Kebede"
                          value={newUserFullName}
                          onChange={(e) => setNewUserFullName(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="block text-slate-600 font-semibold mb-1.5">
                          University Email
                        </label>
                        <input
                          type="email"
                          className="w-full border border-slate-200 rounded-xl p-3 font-mono focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
                          placeholder="martha@mau.edu.et"
                          value={newUserEmail}
                          onChange={(e) => setNewUserEmail(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="block text-slate-600 font-semibold mb-1.5">
                          Assigned System Role
                        </label>
                        <select
                          className="w-full border border-slate-200 rounded-xl p-3 bg-white font-medium focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
                          value={newUserRole}
                          onChange={(e) => setNewUserRole(e.target.value as any)}
                        >
                          <option value="STUDENT">Student</option>
                          <option value="INSTRUCTOR">Instructor Faculty</option>
                          <option value="REGISTRAR">Registrar Staff</option>
                          <option value="DEPARTMENT_HEAD">Department Head</option>
                          <option value="DEAN">College Dean</option>
                          <option value="ADMIN">System Administrator</option>
                        </select>
                      </div>

                      <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={handleAddUser}
                        disabled={creatingUser}
                        className="w-full bg-gradient-to-r from-primary to-indigo-600 hover:opacity-95 text-white py-3 rounded-xl font-bold shadow-lg shadow-primary/30 transition disabled:opacity-50 flex items-center justify-center space-x-2"
                      >
                        {creatingUser ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            <span>Creating…</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-4 h-4" />
                            <span>Create User Account</span>
                          </>
                        )}
                      </motion.button>
                    </div>
                  </div>

                  {/* User list */}
                  <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                      <div>
                        <h3 className="font-display font-bold text-slate-900">Active Directory</h3>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {filteredUsers.length} of {users.length} accounts
                        </p>
                      </div>
                      <div className="relative w-full sm:w-64">
                        <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
                        <input
                          type="text"
                          placeholder="Search users…"
                          value={userSearch}
                          onChange={(e) => setUserSearch(e.target.value)}
                          className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
                        />
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto pr-1 space-y-2">
                      {filteredUsers.map((u) => (
                        <motion.div
                          key={u.id}
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          className="py-3 first:pt-0 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 text-xs"
                        >
                          <div className="flex items-center space-x-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-slate-700 to-slate-900 flex items-center justify-center text-white text-xs font-bold shrink-0">
                              {u.fullName.charAt(0)}
                            </div>
                            <div className="min-w-0">
                              <strong className="text-slate-800 text-sm block truncate">
                                {u.fullName}
                              </strong>
                              <p className="text-[11px] text-slate-500 font-mono truncate">
                                {u.email}
                              </p>
                              <span className="inline-block mt-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                                {u.role}
                              </span>
                            </div>
                          </div>
                          <button
                            onClick={() => toggleUserStatus(u.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold self-start sm:self-center shrink-0 flex items-center space-x-1.5 transition ${
                              u.isActive
                                ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
                                : "bg-red-50 text-red-700 hover:bg-red-100 border border-red-200"
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                u.isActive ? "bg-emerald-500" : "bg-red-500"
                              }`}
                            />
                            <span>{u.isActive ? "Active" : "Disabled"}</span>
                          </button>
                        </motion.div>
                      ))}

                      {filteredUsers.length === 0 && (
                        <div className="text-center py-12 text-slate-400 text-xs">
                          No users match your search.
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ==================== AUDIT ==================== */}
              {activeTab === "audit" && (
                <motion.div
                  key="audit"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                  className="space-y-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h2 className="text-2xl font-display font-bold text-slate-900">
                        Infrastructure Audit Trail
                      </h2>
                      <p className="text-sm text-slate-500">
                        {auditLogs.length} recorded events • real-time ledger
                      </p>
                    </div>
                    <div className="relative w-full sm:w-72">
                      <Search className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
                      <input
                        type="text"
                        placeholder="Search logs…"
                        value={auditSearch}
                        onChange={(e) => setAuditSearch(e.target.value)}
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
                      />
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs md:text-sm min-w-[900px]">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-mono text-[10px] uppercase tracking-wider">
                            <th className="p-4">Timestamp</th>
                            <th className="p-4">User</th>
                            <th className="p-4">Role</th>
                            <th className="p-4">Action</th>
                            <th className="p-4">Details</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {filteredAuditLogs.map((log) => (
                            <tr key={log.id} className="hover:bg-slate-50/60 transition">
                              <td className="p-4 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                                <Clock className="w-3 h-3 inline mr-1 text-slate-400" />
                                {new Date(log.timestamp).toLocaleString()}
                              </td>
                              <td className="p-4 font-semibold text-slate-800">
                                {log.userName}
                              </td>
                              <td className="p-4">
                                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                                  {log.userRole}
                                </span>
                              </td>
                              <td className="p-4 text-primary font-bold font-mono text-[11px]">
                                {log.action}
                              </td>
                              <td className="p-4 text-slate-600 text-xs">{log.description}</td>
                            </tr>
                          ))}
                          {filteredAuditLogs.length === 0 && (
                            <tr>
                              <td colSpan={5} className="p-12 text-center text-slate-400 text-sm">
                                No audit events found.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ==================== HEALTH ==================== */}
              {activeTab === "health" && (
                <motion.div
                  key="health"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                  className="space-y-5"
                >
                  <div>
                    <h2 className="text-2xl font-display font-bold text-slate-900">
                      Virtual Infrastructure Telemetry
                    </h2>
                    <p className="text-sm text-slate-500">
                      Live system health metrics for all core services
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <HealthCard
                      icon={Zap}
                      label="Processor Load"
                      value="14.2%"
                      status="Nominal"
                      statusType="ok"
                      accent="from-blue-500 to-indigo-600"
                    />
                    <HealthCard
                      icon={HardDrive}
                      label="Memory Pool"
                      value="3.4 / 8 GB"
                      status="Healthy"
                      statusType="ok"
                      accent="from-emerald-500 to-teal-600"
                    />
                    <HealthCard
                      icon={Wifi}
                      label="API Ingress"
                      value="22 req/min"
                      status="Nominal"
                      statusType="ok"
                      accent="from-amber-500 to-orange-600"
                    />
                    <HealthCard
                      icon={Server}
                      label="Ingress Router"
                      value="Nginx :3000"
                      status="Bound"
                      statusType="ok"
                      accent="from-violet-500 to-purple-600"
                    />
                  </div>

                  <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
                    <div className="flex items-center space-x-2">
                      <Database className="w-5 h-5 text-primary" />
                      <h3 className="font-display font-bold text-slate-900">
                        Service Status Overview
                      </h3>
                    </div>
                    <div className="space-y-3">
                      <ServiceRow name="PostgreSQL Primary" status="Online" uptime="99.99%" />
                      <ServiceRow name="Redis Cache Layer" status="Online" uptime="99.98%" />
                      <ServiceRow name="Django API (Gunicorn)" status="Online" uptime="99.97%" />
                      <ServiceRow name="React Frontend (Nginx)" status="Online" uptime="100.00%" />
                      <ServiceRow name="Groq AI Bridge" status="Online" uptime="99.95%" />
                      <ServiceRow name="Zoom Integration" status="Online" uptime="99.91%" />
                    </div>
                  </div>

                  <div className="bg-gradient-to-br from-emerald-50 to-teal-50 border border-emerald-200 rounded-2xl p-6 shadow-sm flex items-start space-x-4">
                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-md shrink-0">
                      <Shield className="w-6 h-6 text-white" />
                    </div>
                    <div>
                      <h3 className="font-display font-bold text-emerald-900 text-lg">
                        All Systems Operational
                      </h3>
                      <p className="text-sm text-emerald-800/80 mt-1">
                        Every core service is responding within normal parameters. No incidents
                        reported in the last 24 hours. TLS 1.3 enforced across all endpoints.
                      </p>
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ==================== CLEARANCE ==================== */}
              {activeTab === "clearance" && (
                <motion.div
                  key="clearance"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                >
                  <SmartClearancePortal user={user} isOfficerMode={true} />
                </motion.div>
              )}

              {/* ==================== FACILITIES ==================== */}
              {activeTab === "facilities" && (
                <motion.div
                  key="facilities"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                >
                  <SmartCampusFacilities user={user} />
                </motion.div>
              )}

              {/* ==================== DORMITORY ==================== */}
              {activeTab === "dormitory" && (
                <motion.div
                  key="dormitory"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                >
                  <DormitoryManagement user={user} />
                </motion.div>
              )}

              {/* ==================== INVENTORY (NEW) ==================== */}
              {activeTab === "inventory" && (
                <motion.div
                  key="inventory"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                  className="space-y-6"
                >
                  <div className="p-6 bg-white border border-slate-200 rounded-2xl shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div>
                      <h3 className="font-bold text-slate-900 text-base flex items-center space-x-2">
                        <Boxes className="w-5 h-5 text-amber-600" />
                        <span>Material Management & Store Oversight (የንብረትና ዕቃ ቁጥጥር)</span>
                      </h3>
                      <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                        Institutional oversight of campus supplies, ICT infrastructure, laboratory apparatus, chemicals, and capitalized fixed assets managed by the Property & Store Administration Directorate.
                      </p>
                    </div>

                    <div className="flex items-center space-x-2 shrink-0">
                      <div className="text-right text-xs">
                        <span className="text-slate-400 block text-[10px] font-mono">Store Controller:</span>
                        <strong className="text-slate-800">Solomon Kassa (Store Officer)</strong>
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-4 lg:grid-cols-2">
                    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                      <h4 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-800">Department & Lab Registry</h4>
                      <form onSubmit={createMMSDepartment} className="mb-3 flex flex-wrap gap-2">
                        <input required placeholder="Code (e.g. PHYSICS)" value={newDepartment.code} onChange={(event) => setNewDepartment({ ...newDepartment, code: event.target.value })} className="min-w-28 flex-1 rounded-lg border px-2 py-2 text-xs" />
                        <input required placeholder="Department or lab name" value={newDepartment.name} onChange={(event) => setNewDepartment({ ...newDepartment, name: event.target.value })} className="min-w-36 flex-1 rounded-lg border px-2 py-2 text-xs" />
                        <input placeholder="Dashboard title (optional)" value={newDepartment.dashboardTitle} onChange={(event) => setNewDepartment({ ...newDepartment, dashboardTitle: event.target.value })} className="min-w-44 flex-1 rounded-lg border px-2 py-2 text-xs" />
                        <button className="rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white">Add</button>
                        <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={newDepartment.isShared} onChange={(event) => setNewDepartment({ ...newDepartment, isShared: event.target.checked })} />Shared store</label>
                        <label className="w-full space-y-1 text-[11px]">
                          <span>Categories available to this operational unit</span>
                          <select multiple value={newDepartment.categories.map(String)} onChange={(event) => setNewDepartment({
                            ...newDepartment,
                            categories: Array.from(event.target.selectedOptions, (option) => Number(option.value)),
                          })} className="min-h-20 w-full rounded-lg border px-2 py-2">
                            {mmsCategories.filter((category) => category.isActive).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                          </select>
                        </label>
                      </form>
                      <div className="mb-2 flex gap-2">
                        <select value={unitCategoryEditorId} onChange={(event) => {
                          const department = mmsDepartments.find((entry) => entry.id === Number(event.target.value));
                          setUnitCategoryEditorId(event.target.value);
                          setUnitCategoryEditorValues(department?.categories || []);
                        }} className="min-w-0 flex-1 rounded-lg border px-2 py-2 text-xs">
                          <option value="">Edit unit categories</option>
                          {mmsDepartments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                        </select>
                        <button type="button" disabled={!unitCategoryEditorId} onClick={() => void saveUnitCategories()} className="rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50">Save categories</button>
                      </div>
                      {unitCategoryEditorId && <select multiple value={unitCategoryEditorValues.map(String)} onChange={(event) => setUnitCategoryEditorValues(Array.from(event.target.selectedOptions, (option) => Number(option.value)))} className="mb-2 min-h-20 w-full rounded-lg border px-2 py-2 text-xs">
                        {mmsCategories.filter((category) => category.isActive).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                      </select>}
                      <div className="max-h-36 space-y-1 overflow-y-auto">
                        {mmsDepartments.map((department) => <div key={department.id} className="flex justify-between gap-2 text-xs"><span>{department.name} {department.dashboardTitle && <span className="text-slate-500">— {department.dashboardTitle}</span>} <span className="text-slate-400">({department.code})</span></span><button type="button" onClick={() => void toggleMMSDepartment(department)} className="font-bold text-amber-700">{department.isActive ? "Deactivate" : "Activate"}</button></div>)}
                      </div>
                    </section>
                    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                      <h4 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-800">Item Category Registry</h4>
                      <form onSubmit={createMMSCategory} className="mb-3 flex flex-wrap gap-2">
                        <input required placeholder="Category code" value={newCategory.code} onChange={(event) => setNewCategory({ ...newCategory, code: event.target.value })} className="min-w-28 flex-1 rounded-lg border px-2 py-2 text-xs" />
                        <input required placeholder="Category name" value={newCategory.name} onChange={(event) => setNewCategory({ ...newCategory, name: event.target.value })} className="min-w-36 flex-1 rounded-lg border px-2 py-2 text-xs" />
                        <button className="rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white">Add</button>
                        <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={newCategory.requiresChemicalControls} onChange={(event) => setNewCategory({ ...newCategory, requiresChemicalControls: event.target.checked })} />Chemical / clinical fields</label>
                        <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={newCategory.requiresAssetControls} onChange={(event) => setNewCategory({ ...newCategory, requiresAssetControls: event.target.checked })} />Equipment fields</label>
                        <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={newCategory.requiresExpiryTracking} onChange={(event) => setNewCategory({ ...newCategory, requiresExpiryTracking: event.target.checked })} />Expiry tracking</label>
                        <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={newCategory.requiresBatchTracking} onChange={(event) => setNewCategory({ ...newCategory, requiresBatchTracking: event.target.checked })} />Batch / lot tracking</label>
                        <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={newCategory.requiresStorageCondition} onChange={(event) => setNewCategory({ ...newCategory, requiresStorageCondition: event.target.checked })} />Storage condition</label>
                        <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={newCategory.requiresSpecification} onChange={(event) => setNewCategory({ ...newCategory, requiresSpecification: event.target.checked })} />Specification / size</label>
                      </form>
                      <div className="max-h-36 space-y-1 overflow-y-auto">
                        {mmsCategories.map((category) => <div key={category.id} className="flex justify-between gap-2 text-xs"><span>{category.name} <span className="text-slate-400">({category.code})</span></span><button type="button" onClick={() => void toggleMMSCategory(category)} className="font-bold text-amber-700">{category.isActive ? "Deactivate" : "Activate"}</button></div>)}
                      </div>
                    </section>
                  </div>
                  <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">MMS User Unit Assignment</h4>
                      {canManageStaff && (
                        <button
                          type="button"
                          onClick={() => setActiveTab("staff")}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Create Staff Account
                        </button>
                      )}
                    </div>
                    <form onSubmit={assignMMSUser} className="grid gap-3 md:grid-cols-2">
                      <label className="space-y-1 text-xs"><span className="font-semibold">Existing user</span>
                        <select required value={mmsAssignment.userId} onChange={(event) => setMmsAssignment({ ...mmsAssignment, userId: event.target.value })} className="w-full rounded-lg border px-2 py-2">
                          <option value="">Select user</option>
                          {users.map((entry) => <option key={entry.id} value={entry.id}>{entry.fullName} ({entry.username}) — {entry.role}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1 text-xs"><span className="font-semibold">MMS platform role</span>
                        <select value={mmsAssignment.role} onChange={(event) => setMmsAssignment({ ...mmsAssignment, role: event.target.value })} className="w-full rounded-lg border px-2 py-2">
                          {["STOREKEEPER", "PROCUREMENT_FINANCE", "SAFETY_OFFICER", "SECURITY_GUARD"].map((roleName) => <option key={roleName} value={roleName}>{roleName.replace(/_/g, " ")}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1 text-xs"><span className="font-semibold">Operational unit</span>
                        <select required value={mmsAssignment.unitId} onChange={(event) => setMmsAssignment({ ...mmsAssignment, unitId: event.target.value, categoryIds: [] })} className="w-full rounded-lg border px-2 py-2">
                          <option value="">Select active unit</option>
                          {mmsDepartments.filter((department) => department.isActive).map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1 text-xs"><span className="font-semibold">Optional narrower category scope</span>
                        <select multiple value={mmsAssignment.categoryIds.map(String)} onChange={(event) => setMmsAssignment({
                          ...mmsAssignment,
                          categoryIds: Array.from(event.target.selectedOptions, (option) => Number(option.value)),
                        })} className="min-h-20 w-full rounded-lg border px-2 py-2" disabled={!selectedUnit}>
                          {mmsCategories.filter((category) => category.isActive && selectedUnit?.categories.includes(category.id)).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                        </select>
                      </label>
                      <button className="rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white md:col-span-2">Save MMS assignment</button>
                    </form>
                  </section>

                  {/* High-level KPIs */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="p-5 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-1">
                      <span className="text-xs text-slate-500">Total Asset Valuation</span>
                      <div className="text-2xl font-bold font-mono text-slate-900 tabular-nums">
                        {inventoryItems.reduce((sum, it) => sum + (it.totalValueETB || it.quantityInStock * it.unitCostETB), 0).toLocaleString()} <span className="text-xs font-normal text-slate-400">ETB</span>
                      </div>
                      <span className="text-[11px] text-emerald-600 font-semibold">Active Capital Inventory</span>
                    </div>

                    <div className="p-5 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-1">
                      <span className="text-xs text-slate-500">Catalog SKUs</span>
                      <div className="text-2xl font-bold font-mono text-slate-900 tabular-nums">
                        {inventoryItems.length} <span className="text-xs font-normal text-slate-400">Items</span>
                      </div>
                      <span className="text-[11px] text-slate-500">{mmsDepartments.filter((department) => department.isActive).length} active departments and labs</span>
                    </div>

                    <div className="p-5 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-1">
                      <span className="text-xs text-slate-500">Low Stock Warnings</span>
                      <div className="text-2xl font-bold font-mono text-amber-600 tabular-nums">
                        {inventoryItems.filter((i) => i.quantityInStock <= i.minThreshold).length} <span className="text-xs font-normal text-slate-400">Items</span>
                      </div>
                      <span className="text-[11px] text-slate-500">Requires PO replenishment</span>
                    </div>
                  </div>

                  {/* Items Inventory Table */}
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                    <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                      <h4 className="font-bold text-xs text-slate-800 uppercase tracking-wider font-mono">
                        Store Catalog Ledger & Stock Distribution
                      </h4>
                      <span className="text-xs text-slate-400 font-mono">
                        {inventoryItems.length} Verified SKUs
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500 font-mono text-[11px] uppercase border-b border-slate-200">
                          <tr>
                            <th className="py-2.5 px-4">Item Code</th>
                            <th className="py-2.5 px-4">Item Name</th>
                            <th className="py-2.5 px-4">Category</th>
                            <th className="py-2.5 px-4">Location</th>
                            <th className="py-2.5 px-4 text-right">In Stock</th>
                            <th className="py-2.5 px-4 text-right">Unit Price</th>
                            <th className="py-2.5 px-4 text-right">Total (ETB)</th>
                            <th className="py-2.5 px-4 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {inventoryItems.map((item) => (
                            <tr key={item.id} className="hover:bg-slate-50/60">
                              <td className="py-3 px-4 font-mono font-bold text-slate-900">{item.itemCode}</td>
                              <td className="py-3 px-4 font-medium text-slate-800 max-w-xs truncate">{item.name}</td>
                              <td className="py-3 px-4 font-mono text-slate-500">{item.category}</td>
                              <td className="py-3 px-4 text-slate-600 truncate max-w-xs">{item.warehouseLocation}</td>
                              <td className="py-3 px-4 text-right font-mono font-bold">
                                {item.quantityInStock} <span className="text-[11px] font-normal text-slate-400">{item.unit}</span>
                              </td>
                              <td className="py-3 px-4 text-right font-mono">{item.unitCostETB.toLocaleString()}</td>
                              <td className="py-3 px-4 text-right font-mono font-bold text-slate-900">
                                {(item.totalValueETB || item.quantityInStock * item.unitCostETB).toLocaleString()} ETB
                              </td>
                              <td className="py-3 px-4 text-center">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                    item.quantityInStock <= item.minThreshold
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-emerald-100 text-emerald-800"
                                  }`}
                                >
                                  {item.quantityInStock <= item.minThreshold ? "LOW STOCK" : "IN STOCK"}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ==================== HARDWARE (NEW) ==================== */}
              {activeTab === "hardware" && (
                <motion.div
                  key="hardware"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                >
                  <SmartCampusHardwareHub user={user} />
                </motion.div>
              )}

              {/* ==================== ALERTS ==================== */}
              {activeTab === "alerts" && (
                <motion.div
                  key="alerts"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                >
                  <SmartCampusAlerts user={user} />
                </motion.div>
              )}

              {/* ==================== MEDIA ==================== */}
              {activeTab === "media" && (
                <motion.div
                  key="media"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  transition={{ duration: 0.35 }}
                >
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-sm">
                    <CampusMediaBroadcast />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </main>
      </div>

      <AcademicFooter />
    </div>
  );
}

/* ==================== SUB-COMPONENTS ==================== */

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  accent,
  delay = 0,
}: {
  icon: typeof Users;
  label: string;
  value: string;
  sub: string;
  accent: string;
  delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay }}
      whileHover={{ y: -4 }}
      className="relative bg-white rounded-2xl border border-slate-200 shadow-lg shadow-slate-200/40 p-5 overflow-hidden"
    >
      <div
        className={`absolute top-0 right-0 w-32 h-32 bg-gradient-to-br ${accent} opacity-10 rounded-full blur-2xl -mr-10 -mt-10`}
      />
      <div className="relative space-y-3">
        <div
          className={`w-11 h-11 rounded-xl bg-gradient-to-br ${accent} flex items-center justify-center shadow-md`}
        >
          <Icon className="w-5 h-5 text-white" />
        </div>
        <div>
          <span className="block text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest">
            {label}
          </span>
          <strong className="block text-2xl font-display font-bold text-slate-900 mt-1">
            {value}
          </strong>
          <span className="block text-[11px] text-slate-500 mt-0.5">{sub}</span>
        </div>
      </div>
    </motion.div>
  );
}

function HealthCard({
  icon: Icon,
  label,
  value,
  status,
  statusType,
  accent,
}: {
  icon: typeof Users;
  label: string;
  value: string;
  status: string;
  statusType: "ok" | "warning" | "error";
  accent: string;
}) {
  const statusColor =
    statusType === "ok"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : statusType === "warning"
      ? "bg-amber-50 text-amber-700 border-amber-200"
      : "bg-red-50 text-red-700 border-red-200";
  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -4 }}
      className="bg-slate-900 text-white rounded-2xl p-5 border border-slate-800 shadow-lg overflow-hidden relative"
    >
      <div
        className={`absolute top-0 right-0 w-24 h-24 bg-gradient-to-br ${accent} opacity-20 rounded-full blur-2xl -mr-8 -mt-8`}
      />
      <div className="relative space-y-3">
        <div
          className={`w-10 h-10 rounded-xl bg-gradient-to-br ${accent} flex items-center justify-center shadow-md`}
        >
          <Icon className="w-5 h-5 text-white" />
        </div>
        <div>
          <span className="block text-[10px] text-slate-400 uppercase font-mono tracking-wider font-bold">
            {label}
          </span>
          <strong className="block text-xl font-display font-bold font-mono mt-1">
            {value}
          </strong>
        </div>
        <span
          className={`inline-flex items-center space-x-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${statusColor}`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
          <span>{status}</span>
        </span>
      </div>
    </motion.div>
  );
}

function ServiceRow({
  name,
  status,
  uptime,
}: {
  name: string;
  status: string;
  uptime: string;
}) {
  return (
    <div className="flex items-center justify-between py-2 border-b border-slate-100 last:border-0">
      <div className="flex items-center space-x-3">
        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
        <span className="text-sm font-medium text-slate-700">{name}</span>
      </div>
      <div className="flex items-center space-x-4">
        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
          {status}
        </span>
        <span className="text-xs font-mono text-slate-500 w-16 text-right">{uptime}</span>
      </div>
    </div>
  );
}
