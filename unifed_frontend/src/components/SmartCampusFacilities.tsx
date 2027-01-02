import { useState, FormEvent, useEffect } from "react";
import type { User, FacilityBooking } from "../types";
import { CampusDatabase } from "../services/api";
import {
  Calendar,
  MapPin,
  Cpu,
  Plus,
  QrCode,
} from "lucide-react";
import { motion } from "motion/react";

interface SmartCampusFacilitiesProps {
  user: User;
}

type ApiRecord = Record<string, unknown>;

interface FacilityRecord {
  id: string;
  name: string;
  code: string;
  campus: string;
  type: string;
  building: string;
  roomNumber: string;
  capacity: number;
  isActive: boolean;
}

interface BookingRecord {
  source: FacilityBooking;
  id: string;
  facilityId: string;
  facilityName: string;
  facilityCode: string;
  campus: string;
  date: string;
  startTime: string;
  endTime: string;
  purpose: string;
  status: string;
  bookedBy: string;
  department: string;
}

const asRecord = (value: unknown): ApiRecord =>
  value && typeof value === "object" ? value as ApiRecord : {};

const fieldValue = (record: ApiRecord, ...keys: string[]): unknown => {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
};

const fieldText = (record: ApiRecord, ...keys: string[]): string => {
  const value = fieldValue(record, ...keys);
  return value === undefined ? "" : String(value).trim();
};

const normalizeCampus = (campus: string): string => {
  const normalized = campus.trim().toLowerCase();
  if (normalized.includes("tulu awulia")) return "Tulu Awulia (Main)";
  if (normalized.includes("masha") || normalized.includes("mekane selam")) return "Mekane Selam Campus";
  return campus.trim();
};

const normalizeFacility = (value: unknown, index: number): FacilityRecord => {
  const record = asRecord(value);
  const active = fieldValue(record, "is_active", "isActive", "active");
  return {
    id: fieldText(record, "id", "facility_id", "facilityId") || `facility-${index}`,
    name: fieldText(record, "name", "facility_name", "facilityName"),
    code: fieldText(record, "facility_code", "facilityCode", "code"),
    campus: normalizeCampus(fieldText(record, "campus")),
    type: fieldText(record, "facility_type", "facilityType", "room_type", "roomType"),
    building: fieldText(record, "building"),
    roomNumber: fieldText(record, "room_number", "roomNumber"),
    capacity: Number(fieldValue(record, "capacity") ?? 0),
    isActive: active === undefined || (active !== false && String(active).toLowerCase() !== "false"),
  };
};

const normalizeBooking = (
  source: FacilityBooking,
  facilities: FacilityRecord[],
): BookingRecord => {
  const record = asRecord(source);
  const nestedFacility = asRecord(fieldValue(record, "facility"));
  const facilityId = fieldText(record, "facility_id", "facilityId")
    || (typeof record.facility === "object" ? fieldText(nestedFacility, "id") : fieldText(record, "facility"));
  const matchedFacility = facilities.find((facility) =>
    facility.id === facilityId || facility.code === facilityId
  );
  return {
    source,
    id: fieldText(record, "id") || `${facilityId}-${fieldText(record, "date")}-${fieldText(record, "start_time", "startTime")}`,
    facilityId,
    facilityName: fieldText(record, "facility_name", "facilityName")
      || fieldText(nestedFacility, "name")
      || matchedFacility?.name
      || "",
    facilityCode: fieldText(record, "facility_code", "facilityCode")
      || fieldText(nestedFacility, "facility_code", "facilityCode")
      || matchedFacility?.code
      || "",
    campus: normalizeCampus(
      fieldText(record, "facility_campus", "facilityCampus", "campus")
      || matchedFacility?.campus
      || "",
    ),
    date: fieldText(record, "date"),
    startTime: fieldText(record, "start_time", "startTime"),
    endTime: fieldText(record, "end_time", "endTime"),
    purpose: fieldText(record, "purpose"),
    status: fieldText(record, "status").toUpperCase(),
    bookedBy: fieldText(record, "requester_name", "requesterName", "booked_by", "bookedBy", "requested_by_name"),
    department: fieldText(record, "department"),
  };
};

export function SmartCampusFacilities({ user }: SmartCampusFacilitiesProps) {
  const [facilities, setFacilities] = useState<FacilityRecord[]>([]);
  const [bookings, setBookings] = useState<FacilityBooking[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [selectedCampus, setSelectedCampus] = useState("ALL");
  const [selectedStatus, setSelectedStatus] = useState("ALL");
  const [showBookingModal, setShowBookingModal] = useState<boolean>(false);
  const [selectedPass, setSelectedPass] = useState<FacilityBooking | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // New Booking Form State
  const [facilityName, setFacilityName] = useState("");
  const [facilityCode, setFacilityCode] = useState("");
  const [campus, setCampus] = useState("");
  const [roomType, setRoomType] = useState("LAB");
  const [bookingDate, setBookingDate] = useState(new Date().toISOString().split("T")[0]);
  const [startTime, setStartTime] = useState("14:00");
  const [endTime, setEndTime] = useState("17:00");
  const [purpose, setPurpose] = useState("");
  const [capacity, setCapacity] = useState(40);

  // ✅ FIXED: real load on mount
  useEffect(() => {
    let mounted = true;

    (async () => {
      const [facilityResult, bookingResult] = await Promise.allSettled([
        CampusDatabase.getFacilities(),
        CampusDatabase.getFacilityBookings(),
      ]);
      if (!mounted) return;

      if (facilityResult.status === "fulfilled") {
        setFacilities(Array.isArray(facilityResult.value)
          ? facilityResult.value.map((facility, index) => normalizeFacility(facility, index))
          : []);
      } else {
        console.warn("[facilities] Failed to load facilities:", facilityResult.reason);
        setFacilities([]);
      }

      if (bookingResult.status === "fulfilled") {
        setBookings(Array.isArray(bookingResult.value) ? bookingResult.value : []);
      } else {
        console.warn("[facilities] Failed to load bookings:", bookingResult.reason);
        setBookings([]);
      }

      setIsLoading(false);
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const bookingRecords = bookings.map((booking) => normalizeBooking(booking, facilities));
  const availableFacilities = facilities.filter((facility) => facility.isActive);
  const visibleFacilities = facilities.filter((facility) =>
    selectedCampus === "ALL" || facility.campus === selectedCampus
  );
  const statusOptions = Array.from(new Set(
    bookingRecords.map((booking) => booking.status).filter(Boolean)
  )).sort();
  const filteredBookings = bookingRecords.filter((booking) =>
    (selectedCampus === "ALL" || booking.campus === selectedCampus)
    && (selectedStatus === "ALL" || booking.status === selectedStatus)
  );

  const availabilityFor = (facility: FacilityRecord): string => {
    const reservations = bookingRecords.filter((booking) =>
      (booking.facilityId === facility.id || booking.facilityCode === facility.code)
      && booking.date === bookingDate
      && !["CANCELLED", "REJECTED"].includes(booking.status)
    );
    if (reservations.some((booking) => ["APPROVED", "CONFIRMED"].includes(booking.status))) {
      return "Reserved";
    }
    return reservations.length ? "Pending" : "Available";
  };

  const selectFacility = (facility: FacilityRecord) => {
    setFacilityCode(facility.code);
    setFacilityName(facility.name);
    setCampus(facility.campus);
    setRoomType(facility.type || "LAB");
    setCapacity(facility.capacity);
  };

  const openBookingModal = () => {
    if (availableFacilities.length > 0) selectFacility(availableFacilities[0]);
    setShowBookingModal(true);
  };

  // ✅ FIXED: await the save, then refresh
  const handleCreateBooking = async (e: FormEvent) => {
    e.preventDefault();
    if (!purpose.trim()) {
      alert("Please enter the academic purpose of the facility reservation.");
      return;
    }

    setIsSaving(true);
    try {
      // Validate times before hitting the API
      if (!bookingDate || !startTime || !endTime) {
        alert("Please fill in date, start time, and end time.");
        setIsSaving(false);
        return;
      }
      if (endTime <= startTime) {
        alert("End time must be after start time.");
        setIsSaving(false);
        return;
      }

      const payload = {
        facility_name: facilityName,
        facility_code: facilityCode,
        campus,
        room_type: roomType,
        booked_by: user.fullName,
        booked_by_role: user.role,
        date: bookingDate,
        start_time: startTime,   // "HH:MM" — matches DRF TimeField
        end_time: endTime,       // "HH:MM" — matches DRF TimeField
        purpose,
        capacity,
        resources_equipped: [
          "Standard Network Backbone",
          "Smart Board",
          "Power Backup UPS",
        ],
      };

      const created: any = await CampusDatabase.addFacilityBooking(payload);

      // Refresh from server
      const refreshed = await CampusDatabase.getFacilityBookings();
      setBookings(Array.isArray(refreshed) ? refreshed : []);

      // ✅ Fire-and-forget audit log (won't block)
      CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        user.role,
        "FACILITY_RESERVED",
        "FACILITY_BOOKING",
        String(created?.id ?? ""),
        `Reserved ${facilityName} for ${bookingDate} (${startTime} - ${endTime}).`
      ).catch(() => {});

      // Show the security pass
      setSelectedPass(created);
      setShowBookingModal(false);
      setPurpose("");
    } catch (err: any) {
      console.error("[facilities] Booking failed:", err);
      const detail = err?.response?.data
        ? JSON.stringify(err.response.data)
        : err?.message || "Unknown error";
      alert("Reservation failed: " + detail);
    } finally {
      setIsSaving(false);
    }
  };

  const selectedPassRecord = selectedPass ? normalizeBooking(selectedPass, facilities) : null;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="p-6 rounded-2xl bg-gradient-to-r from-cyan-900 via-primary to-blue-900 text-white shadow-md flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center space-x-2">
            <Cpu className="w-6 h-6 text-cyan-400" />
            <h2 className="font-serif font-bold text-xl sm:text-2xl tracking-tight">
              Smart Campus Labs & Facility Hub
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-cyan-100 max-w-2xl">
            Browse campus facilities and review reservations from live campus records.
          </p>
        </div>

        <button
          onClick={openBookingModal}
          disabled={availableFacilities.length === 0}
          className="px-4 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-bold text-xs sm:text-sm flex items-center space-x-2 transition shadow-lg cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Reserve Lab / Hall</span>
        </button>
      </div>

      {/* Filter Tabs & Campus Selection */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="flex items-center space-x-2">
          <MapPin className="w-4 h-4 text-primary" />
          <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Filter Campus:</span>
        </div>

        <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold">
          <button
            onClick={() => setSelectedCampus("ALL")}
            className={`px-3 py-1.5 rounded-lg transition ${
              selectedCampus === "ALL"
                ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-bold shadow-xs"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            All Campuses
          </button>
          <button
            onClick={() => setSelectedCampus("Tulu Awulia (Main)")}
            className={`px-3 py-1.5 rounded-lg transition ${
              selectedCampus === "Tulu Awulia (Main)"
                ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-bold shadow-xs"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            Tulu Awulia (Main)
          </button>
          <button
            onClick={() => setSelectedCampus("Mekane Selam Campus")}
            className={`px-3 py-1.5 rounded-lg transition ${
              selectedCampus === "Mekane Selam Campus"
                ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-bold shadow-xs"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            Mekane Selam Campus
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
          Status
          <select
            value={selectedStatus}
            onChange={(event) => setSelectedStatus(event.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All statuses</option>
            {statusOptions.map((status) => (
              <option key={status} value={status}>{status}</option>
            ))}
          </select>
        </label>
      </div>

      {/* Available Labs Showcase Cards */}
      {isLoading ? (
        <div className="text-center py-8 text-xs text-slate-400 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
          Loading facilities…
        </div>
      ) : visibleFacilities.length === 0 ? (
        <div className="text-center py-8 text-xs text-slate-500 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
          No facilities are available for this campus.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {visibleFacilities.map((facility) => {
            const availability = availabilityFor(facility);
            const availabilityClass = availability === "Reserved"
              ? "bg-rose-100 text-rose-800 border-rose-200"
              : availability === "Pending"
              ? "bg-amber-100 text-amber-800 border-amber-200"
              : "bg-emerald-100 text-emerald-800 border-emerald-200";
            return (
            <div
              key={facility.id}
              className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3"
            >
              <div className="flex items-start justify-between">
                <span className="px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-cyan-50 dark:bg-cyan-950 text-cyan-700 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800">
                  {facility.code || "No room code"}
                </span>
                <span className={`rounded-full border px-2 py-1 text-[10px] font-bold ${facility.isActive ? availabilityClass : "bg-slate-100 text-slate-600 border-slate-300"}`}>
                  {facility.isActive ? availability : "Inactive"}
                </span>
              </div>

              <div>
                <h4 className="font-serif font-bold text-sm text-slate-900 dark:text-slate-100">
                  {facility.name || "Unnamed facility"}
                </h4>
                {(facility.building || facility.roomNumber) && (
                  <p className="text-xs text-slate-500 mt-1">
                    {[facility.building, facility.roomNumber].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-800">
                <span>{facility.type || "Facility"}{facility.capacity > 0 ? ` · ${facility.capacity} seats` : ""}</span>
                <span className="font-semibold text-primary">{facility.campus || "Campus unavailable"}</span>
              </div>
            </div>
            );
          })}
        </div>
      )}

      {/* Active Scheduled Bookings */}
      <div className="space-y-2">
        <h4 className="font-serif font-bold text-base text-slate-900 dark:text-slate-100 flex items-center space-x-2">
          <Calendar className="w-5 h-5 text-primary" />
          <span>Confirmed Facility Schedules & Passes</span>
        </h4>

        {isLoading ? (
          <div className="text-center py-8 text-xs text-slate-400 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
            Loading facility schedules…
          </div>
        ) : filteredBookings.length === 0 ? (
          <div className="text-center py-8 text-xs text-slate-500 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
            No facility schedules match the selected filters.
          </div>
        ) : (
          <div className="space-y-2">
            {filteredBookings.map((booking) => (
              <div
                key={booking.id}
                className="rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-3 text-white shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm">{booking.facilityName || "Facility name unavailable"}</span>
                    {booking.facilityCode && (
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-mono font-bold text-cyan-200">
                        {booking.facilityCode}
                      </span>
                    )}
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      ["APPROVED", "CONFIRMED"].includes(booking.status)
                        ? "bg-emerald-400/20 text-emerald-200"
                        : booking.status === "PENDING"
                        ? "bg-amber-400/20 text-amber-200"
                        : ["CANCELLED", "REJECTED"].includes(booking.status)
                        ? "bg-rose-400/20 text-rose-200"
                        : "bg-slate-700 text-slate-200"
                    }`}>
                      {booking.status || "STATUS UNKNOWN"}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-300">
                    <span><strong className="text-slate-100">Date &amp; time:</strong> {booking.date || "Date unavailable"}{booking.startTime ? ` · ${booking.startTime}${booking.endTime ? `–${booking.endTime}` : ""}` : ""}</span>
                    {booking.purpose && <span><strong className="text-slate-100">Purpose:</strong> {booking.purpose}</span>}
                    <span>
                      <strong className="text-slate-100">Booked by:</strong>{" "}
                      {booking.bookedBy || "Name unavailable"}
                      {booking.department ? ` · ${booking.department}` : ""}
                    </span>
                  </div>
                </div>

                <button
                  onClick={() => setSelectedPass(booking.source)}
                  className="shrink-0 rounded-lg bg-cyan-300 px-3 py-2 text-slate-950 font-bold text-[11px] flex items-center space-x-1.5 transition hover:bg-cyan-200"
                >
                  <QrCode className="w-4 h-4" />
                  <span>Security Pass</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Booking Creation Modal */}
      {showBookingModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-3xl max-w-xl w-full p-6 sm:p-8 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-5"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div className="flex items-center space-x-2">
                <Cpu className="w-6 h-6 text-primary" />
                <h3 className="font-serif font-bold text-lg">Reserve Academic Facility / Lab</h3>
              </div>
              <button
                onClick={() => setShowBookingModal(false)}
                className="text-slate-400 hover:text-slate-600 font-bold text-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateBooking} className="space-y-4 text-xs sm:text-sm">
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 dark:text-slate-300">Select Target Facility</label>
                <select
                  value={facilityCode}
                  onChange={(e) => {
                    const sel = availableFacilities.find((f) => f.code === e.target.value);
                    if (sel) selectFacility(sel);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-medium focus:ring-2 focus:ring-primary"
                >
                  <option value="" disabled>Select a facility</option>
                  {availableFacilities.map((f) => (
                    <option key={f.code} value={f.code}>
                      {f.name || f.code} ({f.campus || "Campus unavailable"}{f.capacity > 0 ? ` - ${f.capacity} Seats` : ""})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 dark:text-slate-300">Date</label>
                  <input
                    type="date"
                    value={bookingDate}
                    onChange={(e) => setBookingDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 dark:text-slate-300">Start Time</label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 dark:text-slate-300">End Time</label>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 dark:text-slate-300">
                  Academic / Research Purpose
                </label>
                <textarea
                  rows={3}
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="E.g., Senior Capstone Model Training, AI Deep Learning Workshop, Defense Practice..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-primary"
                />
              </div>

              <div className="flex items-center justify-end space-x-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowBookingModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 rounded-xl bg-primary hover:bg-primary-dark disabled:opacity-60 text-white font-bold cursor-pointer shadow-md flex items-center space-x-2"
                >
                  {isSaving && (
                    <span className="w-3 h-3 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                  )}
                  <span>{isSaving ? "Saving…" : "Confirm Reservation"}</span>
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Security QR Pass Modal */}
      {selectedPass && selectedPassRecord && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-3xl max-w-sm w-full p-6 shadow-2xl border-2 border-primary/40 space-y-4 text-center"
          >
            <div className="flex justify-center">
              <div className="p-3 rounded-2xl bg-cyan-50 dark:bg-cyan-950 text-cyan-600 border border-cyan-200 dark:border-cyan-800">
                <QrCode className="w-16 h-16" />
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Authorized Lab Security Pass
              </span>
              <h3 className="font-serif font-bold text-base">{selectedPassRecord.facilityName || "Facility name unavailable"}</h3>
              <p className="text-xs text-primary font-mono font-bold">{selectedPassRecord.facilityCode}</p>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800 p-3 rounded-xl text-xs space-y-1.5 text-left font-mono">
              <div>
                <span className="text-slate-500">Holder:</span> <strong className="text-slate-900 dark:text-white">{selectedPassRecord.bookedBy || "Name unavailable"}</strong>
              </div>
              <div>
                <span className="text-slate-500">Date:</span> <strong>{selectedPassRecord.date || "Date unavailable"}</strong> ({selectedPassRecord.startTime || "—"} - {selectedPassRecord.endTime || "—"})
              </div>
              <div>
                <span className="text-slate-500">Pass Hash:</span> <span className="text-emerald-600 font-bold">{selectedPassRecord.id}</span>
              </div>
            </div>

            <button
              onClick={() => setSelectedPass(null)}
              className="w-full py-2.5 rounded-xl bg-primary text-white font-bold text-xs cursor-pointer shadow-xs"
            >
              Dismiss Pass
            </button>
          </motion.div>
        </div>
      )}
    </div>
  );
}