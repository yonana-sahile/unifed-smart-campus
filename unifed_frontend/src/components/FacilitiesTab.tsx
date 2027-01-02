import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle, Building2, Check, Layers, Loader2, MoreHorizontal, Plus, RefreshCw, Search, Trash2, X,
} from "lucide-react";
import type { User } from "../types";
import { createFacility, deleteFacility, listFacilities, updateFacility, type Facility } from "../services/facilities";

type Props = {
  user: User;
  pushToast: (toast: { type: "success" | "error"; title: string; message?: string }) => void;
};
type FacilityType = "LAB" | "LECTURE_HALL";
type FacilityForm = {
  name: string;
  blockNumber: string;
  floorNumber: string;
  capacity: string;
  apparatus: string;
  campus: string;
  facilityType: FacilityType;
};

const EMPTY_FORM: FacilityForm = {
  name: "",
  blockNumber: "",
  floorNumber: "",
  capacity: "",
  apparatus: "",
  campus: "Tulu Awulia (Main)",
  facilityType: "LAB",
};

type MenuPosition = { facilityId: string; top: number; right: number };

function facilityTypeLabel(type: string): string {
  return type === "LECTURE_HALL" ? "Lecture Hall" : type === "LAB" ? "Laboratory" : type.replaceAll("_", " ");
}

function statusFor(facility: Facility): "MAINTENANCE" | "ACTIVE" | "INACTIVE" {
  if (facility.maintenanceUntil && new Date(facility.maintenanceUntil).getTime() > Date.now()) return "MAINTENANCE";
  return facility.isActive ? "ACTIVE" : "INACTIVE";
}

export function FacilitiesTab({ pushToast }: Props) {
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [showFacilityModal, setShowFacilityModal] = useState(false);
  const [editingFacility, setEditingFacility] = useState<Facility | null>(null);
  const [form, setForm] = useState<FacilityForm>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<MenuPosition | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<Facility | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const menuAnchorRef = useRef<HTMLButtonElement | null>(null);
  const menuElementRef = useRef<HTMLDivElement | null>(null);

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      setFacilities(await listFacilities());
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not load facilities.";
      setError(message);
      pushToast({ type: "error", title: "Facilities unavailable", message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    const loadInitialFacilities = async () => {
      try {
        const loadedFacilities = await listFacilities();
        if (mounted) setFacilities(loadedFacilities);
      } catch (err) {
        if (mounted) setError(err instanceof Error ? err.message : "Could not load facilities.");
      } finally {
        if (mounted) setLoading(false);
      }
    };
    void loadInitialFacilities();
    return () => { mounted = false; };
  }, []);

  const openMenuId = openMenu?.facilityId;
  useEffect(() => {
    if (!openMenuId) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuElementRef.current?.contains(target) || menuAnchorRef.current?.contains(target)) return;
      setOpenMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    const updateMenuPosition = () => {
      const anchor = menuAnchorRef.current;
      if (!anchor) {
        setOpenMenu(null);
        return;
      }
      const rect = anchor.getBoundingClientRect();
      const menuHeight = 94;
      const top = rect.bottom + menuHeight <= window.innerHeight
        ? rect.bottom + 6
        : Math.max(8, rect.top - menuHeight - 6);
      setOpenMenu((current) => current
        ? { ...current, top, right: Math.max(8, window.innerWidth - rect.right) }
        : current);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [openMenuId]);

  const filteredFacilities = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return facilities;
    return facilities.filter((facility) => [
      facility.name,
      facility.blockNumber,
      String(facility.floorNumber ?? ""),
      ...facility.apparatus,
    ].some((value) => value.toLowerCase().includes(query)));
  }, [facilities, search]);

  const updateForm = <K extends keyof FacilityForm,>(key: K, value: FacilityForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const openAddForm = () => {
    setEditingFacility(null);
    setForm(EMPTY_FORM);
    setShowFacilityModal(true);
  };

  const openEditForm = (facility: Facility) => {
    setEditingFacility(facility);
    setForm({
      name: facility.name,
      blockNumber: facility.blockNumber,
      floorNumber: facility.floorNumber === null ? "" : String(facility.floorNumber),
      capacity: String(facility.capacity),
      apparatus: facility.apparatus.join(", "),
      campus: facility.campus || "Tulu Awulia (Main)",
      facilityType: facility.facilityType === "LECTURE_HALL" ? "LECTURE_HALL" : "LAB",
    });
    setShowFacilityModal(true);
  };

  const openRowMenu = (facility: Facility, button: HTMLButtonElement) => {
    if (openMenu?.facilityId === facility.id) {
      setOpenMenu(null);
      return;
    }
    menuAnchorRef.current = button;
    const rect = button.getBoundingClientRect();
    const menuHeight = 94;
    const top = rect.bottom + menuHeight <= window.innerHeight
      ? rect.bottom + 6
      : Math.max(8, rect.top - menuHeight - 6);
    setOpenMenu({
      facilityId: facility.id,
      top,
      right: Math.max(8, window.innerWidth - rect.right),
    });
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const capacity = Number(form.capacity);
    const floorNumber = Number(form.floorNumber);
    if (!form.name.trim() || !form.blockNumber.trim()
      || !form.capacity.trim() || !form.floorNumber.trim()
      || !Number.isInteger(capacity) || capacity < 1
      || !Number.isInteger(floorNumber) || floorNumber < 0 || floorNumber > 32767) {
      pushToast({ type: "error", title: "Check facility details", message: "Enter a name and block, a positive whole-number capacity, and a floor from 0 to 32767." });
      return;
    }

    setSaving(true);
    try {
      const input = {
        facilityCode: editingFacility?.facilityCode
          || `FAC-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`.slice(0, 20),
        name: form.name.trim(),
        campus: form.campus,
        facilityType: form.facilityType,
        blockNumber: form.blockNumber.trim(),
        floorNumber,
        capacity,
        apparatus: form.apparatus.split(/[,\n;]/).map((item) => item.trim()).filter(Boolean),
      };
      if (editingFacility) await updateFacility(editingFacility.id, input);
      else await createFacility(input);
      setForm(EMPTY_FORM);
      setShowFacilityModal(false);
      pushToast({
        type: "success",
        title: editingFacility ? "Facility updated" : "Facility added",
        message: `${form.name.trim()} ${editingFacility ? "was updated in" : "is now in"} the facility registry.`,
      });
      await refresh();
    } catch (err) {
      const responseData = (err as { response?: { data?: unknown } })?.response?.data;
      const message = responseData
        ? JSON.stringify(responseData)
        : err instanceof Error ? err.message : "Could not add this facility.";
      pushToast({
        type: "error",
        title: editingFacility ? "Facility could not be updated" : "Facility could not be added",
        message,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmingDelete) return;
    const facility = confirmingDelete;
    setDeletingId(facility.id);
    try {
      await deleteFacility(facility.id);
      setConfirmingDelete(null);
      pushToast({ type: "success", title: "Facility deleted", message: `${facility.name} was removed from the registry.` });
      await refresh();
    } catch (err) {
      const responseData = (err as { response?: { data?: unknown } })?.response?.data;
      pushToast({
        type: "error",
        title: "Facility could not be deleted",
        message: responseData ? JSON.stringify(responseData) : err instanceof Error ? err.message : "Could not delete this facility.",
      });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <motion.div
      key="facilities"
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -15 }}
      transition={{ duration: 0.35 }}
      className="space-y-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-display font-bold text-slate-900">Lab &amp; Hall Facilities</h2>
          <p className="text-sm text-slate-500">{facilities.length} facilities in the department registry</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={openAddForm}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-primary-dark"
          >
            <Plus className="h-4 w-4" />
            Add Lab / Hall
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-600 transition hover:border-primary/40 hover:text-primary disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by name, block, floor, or apparatus…"
          aria-label="Search facilities by name, block number, floor number, or apparatus"
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-700 outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
        />
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50/80 p-4">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-red-900">Could not load facilities</p>
            <p className="mt-0.5 text-[11px] text-red-700">{error}</p>
            <button type="button" onClick={() => void refresh()} className="mt-2 text-[11px] font-bold text-red-700 hover:underline">
              Try again
            </button>
          </div>
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="space-y-3 p-5">
            {[0, 1, 2].map((row) => <div key={row} className="h-10 animate-pulse rounded-lg bg-slate-100" />)}
          </div>
        ) : filteredFacilities.length === 0 ? (
          <div className="px-4 py-14 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
              <Building2 className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-700">
              {facilities.length === 0 ? "No labs or halls registered yet" : "No facilities match your search"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {facilities.length === 0 ? "Add a facility to start your department registry." : "Try searching by a different name, block, floor, or apparatus."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">Name</th>
                  <th scope="col" className="px-4 py-3">Block No</th>
                  <th scope="col" className="px-4 py-3">Floor Number</th>
                  <th scope="col" className="px-4 py-3 text-right">Seat Number</th>
                  <th scope="col" className="px-4 py-3">Apparatus</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                  <th scope="col" className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredFacilities.map((facility) => {
                  const status = statusFor(facility);
                  const statusClass = status === "ACTIVE"
                    ? "bg-emerald-100 text-emerald-800"
                    : status === "MAINTENANCE"
                    ? "bg-amber-100 text-amber-800"
                    : "bg-slate-100 text-slate-600";
                  return (
                    <tr key={facility.id} className="align-middle transition-colors hover:bg-slate-50/70">
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-slate-800">{facility.name || "Unnamed facility"}</div>
                        <div className="mt-0.5 text-[10px] font-medium text-slate-400">
                          {facilityTypeLabel(facility.kind)}{facility.campus ? ` · ${facility.campus}` : ""}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-slate-700">{facility.blockNumber || "—"}</td>
                      <td className="px-4 py-3.5 tabular-nums text-slate-700">{facility.floorNumber ?? "—"}</td>
                      <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-slate-700">{facility.capacity}</td>
                      <td className="max-w-sm px-4 py-3">
                        {facility.apparatus.length ? (
                          <div className="flex flex-wrap gap-1.5">
                            {facility.apparatus.map((item, index) => (
                              <span key={`${item}-${index}`} className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                {item}
                              </span>
                            ))}
                          </div>
                        ) : <span className="text-slate-400">—</span>}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold ${statusClass}`}>{status}</span>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <button
                          type="button"
                          aria-label="Row actions"
                          aria-haspopup="menu"
                          aria-expanded={openMenu?.facilityId === facility.id}
                          onClick={(event) => openRowMenu(facility, event.currentTarget)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-slate-500 transition hover:border-slate-200 hover:bg-white hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary/30"
                        >
                          <MoreHorizontal className="h-5 w-5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {openMenu && typeof document !== "undefined" && createPortal(
        <div
          ref={menuElementRef}
          role="menu"
          aria-label="Facility row actions"
          style={{ position: "fixed", top: openMenu.top, right: openMenu.right, zIndex: 80 }}
          className="w-40 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/10"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const facility = facilities.find((item) => item.id === openMenu.facilityId);
              setOpenMenu(null);
              if (facility) openEditForm(facility);
            }}
            className="flex w-full items-center rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-950"
          >
            Edit
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const facility = facilities.find((item) => item.id === openMenu.facilityId);
              setOpenMenu(null);
              if (facility) setConfirmingDelete(facility);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        </div>,
        document.body,
      )}

      <AnimatePresence>
        {showFacilityModal && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.button
              type="button"
              aria-label="Close add facility form"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowFacilityModal(false)}
              className="fixed inset-0 cursor-default bg-slate-950/60 backdrop-blur-sm"
            />
            <motion.section
              role="dialog"
              aria-modal="true"
              aria-labelledby="add-facility-title"
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl"
            >
              <div className="flex items-start justify-between border-b border-slate-100 p-5 sm:p-6">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">Department facility registry</p>
                  <h3 id="add-facility-title" className="mt-1 text-lg font-bold text-slate-900">
                    {editingFacility ? "Edit Lab / Hall" : "Add Lab / Hall"}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    {editingFacility ? "Update the facility details in the live registry." : "Enter facility details to save them to the live registry."}
                  </p>
                </div>
                <button type="button" onClick={() => setShowFacilityModal(false)} aria-label="Close" className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <form onSubmit={handleSave} className="space-y-4 p-5 sm:p-6">
                <label className="block text-xs font-semibold text-slate-700">
                  Lab / Hall Name <span className="text-rose-600">*</span>
                  <input required maxLength={100} value={form.name} onChange={(event) => updateForm("name", event.target.value)}
                    placeholder="e.g. Software Engineering Lab"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Block No <span className="text-rose-600">*</span>
                    <input required maxLength={100} value={form.blockNumber} onChange={(event) => updateForm("blockNumber", event.target.value)}
                      placeholder="e.g. Block A"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Floor Number <span className="text-rose-600">*</span>
                    <input required type="number" min={0} max={32767} step={1} value={form.floorNumber} onChange={(event) => updateForm("floorNumber", event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Seat Number / Capacity <span className="text-rose-600">*</span>
                    <input required type="number" min={1} step={1} value={form.capacity} onChange={(event) => updateForm("capacity", event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Campus <span className="text-rose-600">*</span>
                    <select required value={form.campus} onChange={(event) => updateForm("campus", event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-primary">
                      <option value="Tulu Awulia (Main)">Tulu Awulia (Main)</option>
                      <option value="Masha Campus">Masha Campus</option>
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Facility Type <span className="text-rose-600">*</span>
                    <select required value={form.facilityType} onChange={(event) => updateForm("facilityType", event.target.value === "LECTURE_HALL" ? "LECTURE_HALL" : "LAB")}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-primary">
                      <option value="LAB">Lab</option>
                      <option value="LECTURE_HALL">Hall</option>
                    </select>
                  </label>
                  <div className="flex items-end gap-2 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                    <Layers className="h-4 w-4 shrink-0 text-slate-400" />
                    <span>Block and floor details are searchable from the registry.</span>
                  </div>
                </div>
                <label className="block text-xs font-semibold text-slate-700">
                  Apparatus / Equipment
                  <textarea rows={3} value={form.apparatus} onChange={(event) => updateForm("apparatus", event.target.value)}
                    placeholder="PCs, Projector, Oscilloscopes"
                    className="mt-1.5 w-full resize-y rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
                  <span className="mt-1 block text-[10px] font-normal text-slate-500">Separate items with commas or new lines.</span>
                </label>
                <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                  <button type="button" onClick={() => setShowFacilityModal(false)} disabled={saving}
                    className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50">
                    Cancel
                  </button>
                  <button type="submit" disabled={saving}
                    className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-bold text-white transition hover:bg-primary-dark disabled:opacity-60">
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                    {saving ? "Saving…" : editingFacility ? "Save Changes" : "Save Facility"}
                  </button>
                </div>
              </form>
            </motion.section>
          </div>
        )}
        {confirmingDelete && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
            <motion.button
              type="button"
              aria-label="Close delete confirmation"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setConfirmingDelete(null)}
              className="fixed inset-0 cursor-default bg-slate-950/60 backdrop-blur-sm"
            />
            <motion.section
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="delete-facility-title"
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              className="relative w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <Trash2 className="h-5 w-5" />
              </div>
              <h3 id="delete-facility-title" className="mt-4 text-base font-bold text-slate-900">Delete this facility?</h3>
              <p className="mt-1 text-sm text-slate-600">{confirmingDelete.name} will be removed from the facility registry.</p>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" disabled={Boolean(deletingId)} onClick={() => setConfirmingDelete(null)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50">
                  Cancel
                </button>
                <button type="button" disabled={Boolean(deletingId)} onClick={() => void handleDelete()}
                  className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60">
                  {deletingId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  {deletingId ? "Deleting…" : "Delete facility"}
                </button>
              </div>
            </motion.section>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
