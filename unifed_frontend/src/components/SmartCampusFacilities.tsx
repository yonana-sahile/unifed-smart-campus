import { useState, FormEvent, useEffect, useCallback } from "react";
import type { User, Facility, FacilityBooking } from "../types";
import { CampusDatabase } from "../services/api";
import {
  Calendar,
  Clock,
  MapPin,
  Cpu,
  Users,
  Plus,
  AlertCircle,
  Loader2,
  RefreshCw,
  CheckCircle,
  XCircle,
} from "lucide-react";
import { motion } from "motion/react";

interface SmartCampusFacilitiesProps {
  user: User;
}

function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseLocalDateTime(dateStr: string, timeStr: string): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hours, minutes] = timeStr.split(":").map(Number);
  return new Date(year, month - 1, day, hours, minutes, 0);
}

function isFacilityUnderMaintenance(facility: Facility, requestedStart: Date): boolean {
  if (!facility.maintenance_until) return false;
  const maintenanceUntil = new Date(facility.maintenance_until);
  const now = new Date();
  return maintenanceUntil > now && requestedStart < maintenanceUntil;
}

function isFacilityAvailableForBooking(
  facility: Facility,
  bookingDate: string,
  startTime: string,
  endTime: string,
  existingBookings: FacilityBooking[]
): { available: boolean; reason?: string } {
  if (!facility.is_active) {
    return { available: false, reason: "Facility is inactive" };
  }

  const requestedStart = parseLocalDateTime(bookingDate, startTime);
  if (isFacilityUnderMaintenance(facility, requestedStart)) {
    return {
      available: false,
      reason: facility.maintenance_reason || `Under maintenance until ${facility.maintenance_until}`,
    };
  }

  const facilityBookings = existingBookings.filter(
    (b) => b.facility != null && b.facility === facility.id && b.date === bookingDate && (b.status === "APPROVED" || b.status === "PENDING")
  );

  for (const booking of facilityBookings) {
    const requestedStartStr = startTime;
    const requestedEndStr = endTime;
    const existingStart = booking.start_time;
    const existingEnd = booking.end_time;

    if (requestedStartStr < existingEnd && requestedEndStr > existingStart) {
      return {
        available: false,
        reason: `Conflicts with ${booking.status.toLowerCase()} booking (${existingStart}–${existingEnd})`,
      };
    }
  }

  return { available: true };
}

function hasTimeConflictOnDate(
  facilityId: number,
  bookingDate: string,
  startTime: string,
  endTime: string,
  existingBookings: FacilityBooking[]
): boolean {
  return existingBookings.some(
    (b) =>
      b.facility != null &&
      b.facility === facilityId &&
      b.date === bookingDate &&
      (b.status === "APPROVED" || b.status === "PENDING") &&
      startTime < b.end_time &&
      endTime > b.start_time
  );
}

function getFacilityStatusForDisplay(
  facility: Facility,
  bookingDate: string,
  startTime: string,
  endTime: string,
  existingBookings: FacilityBooking[]
): { label: string; variant: "available" | "booked" | "maintenance" | "inactive" } {
  if (!facility.is_active) {
    return { label: "Inactive", variant: "inactive" };
  }
  const requestedStart = parseLocalDateTime(bookingDate, startTime);
  if (isFacilityUnderMaintenance(facility, requestedStart)) {
    return { label: "Under Maintenance", variant: "maintenance" };
  }
  const busy = hasTimeConflictOnDate(facility.id, bookingDate, startTime, endTime, existingBookings);
  return { label: busy ? "Booked" : "Available", variant: busy ? "booked" : "available" };
}

export function SmartCampusFacilities({ user }: SmartCampusFacilitiesProps) {
  const [bookings, setBookings] = useState<FacilityBooking[]>([]);
  const [isLoadingBookings, setIsLoadingBookings] = useState(true);
  const [bookingsError, setBookingsError] = useState<string | null>(null);

  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [isLoadingFacilities, setIsLoadingFacilities] = useState(true);
  const [facilitiesError, setFacilitiesError] = useState<string | null>(null);

  const [selectedCampus, setSelectedCampus] = useState<"ALL" | "Tulu Awulia (Main)" | "Masha Campus">("ALL");
  const [showBookingModal, setShowBookingModal] = useState<boolean>(false);
  const [selectedPass, setSelectedPass] = useState<FacilityBooking | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [refreshWarning, setRefreshWarning] = useState<string | null>(null);

  const [selectedFacilityId, setSelectedFacilityId] = useState<number | null>(null);
  const [bookingDate, setBookingDate] = useState(getLocalDateString());
  const [startTime, setStartTime] = useState("14:00");
  const [endTime, setEndTime] = useState("17:00");
  const [purpose, setPurpose] = useState("");
  const [expectedAttendees, setExpectedAttendees] = useState(0);
  const [attendeesError, setAttendeesError] = useState<string | null>(null);

  const loadFacilities = useCallback(async () => {
    try {
      setFacilitiesError(null);
      setIsLoadingFacilities(true);
      const data = await CampusDatabase.getFacilities();
      setFacilities(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("[facilities] Failed to load facilities:", err);
      setFacilitiesError("Failed to load facilities from server.");
      setFacilities([]);
    } finally {
      setIsLoadingFacilities(false);
    }
  }, []);

  const loadBookings = useCallback(async () => {
    try {
      setBookingsError(null);
      setIsLoadingBookings(true);
      const data = await CampusDatabase.getFacilityBookings();
      setBookings(Array.isArray(data) ? data : []);
    } catch (err) {
      console.warn("[facilities] Failed to load bookings:", err);
      setBookingsError("Failed to load bookings from server.");
      setBookings([]);
    } finally {
      setIsLoadingBookings(false);
    }
  }, []);

  useEffect(() => {
    loadFacilities();
  }, [loadFacilities]);

  useEffect(() => {
    loadBookings();
  }, [loadBookings]);

  useEffect(() => {
    const facility = facilities.find((f) => f.id === selectedFacilityId);
    if (facility && facility.capacity > 0) {
      const maxAttendees = facility.capacity;
      if (expectedAttendees > maxAttendees) {
        setAttendeesError(`Cannot exceed facility capacity (${maxAttendees})`);
      } else {
        setAttendeesError(null);
      }
    } else {
      setAttendeesError(null);
    }
  }, [selectedFacilityId, facilities, expectedAttendees]);

  const handleCreateBooking = async (e: FormEvent) => {
    e.preventDefault();
    setRefreshWarning(null);

    if (!selectedFacilityId) {
      alert("Please select a facility.");
      return;
    }
    if (!bookingDate) {
      alert("Please select a date.");
      return;
    }
    if (!startTime || !endTime) {
      alert("Please select both start and end time.");
      return;
    }
    if (endTime <= startTime) {
      alert("End time must be after start time.");
      return;
    }
    if (!purpose.trim()) {
      alert("Please enter the academic purpose of the facility reservation.");
      return;
    }
    if (expectedAttendees < 1) {
      alert("Expected attendees must be at least 1.");
      return;
    }

    const facility = facilities.find((f) => f.id === selectedFacilityId);
    if (!facility) {
      alert("Selected facility no longer exists. Please refresh and try again.");
      return;
    }
    if (!facility.is_active) {
      alert("Selected facility is inactive and cannot be booked.");
      return;
    }
    if (facility.capacity === 0) {
      alert("This facility has zero capacity and cannot be booked.");
      return;
    }
    if (expectedAttendees > facility.capacity) {
      alert(`Expected attendees (${expectedAttendees}) cannot exceed facility capacity (${facility.capacity}).`);
      return;
    }

    const requestedStart = parseLocalDateTime(bookingDate, startTime);
    if (isFacilityUnderMaintenance(facility, requestedStart)) {
      alert(`Cannot book: ${facility.maintenance_reason || `Under maintenance until ${facility.maintenance_until}`}.`);
      return;
    }

    const availability = isFacilityAvailableForBooking(facility, bookingDate, startTime, endTime, bookings);
    if (!availability.available) {
      alert(`Cannot book: ${availability.reason}. Final availability is confirmed by the backend.`);
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        facility: selectedFacilityId,
        date: bookingDate,
        start_time: startTime,
        end_time: endTime,
        purpose,
        expected_attendees: expectedAttendees,
      };

      const created = await CampusDatabase.addFacilityBooking(payload);

      try {
        const refreshed = await CampusDatabase.getFacilityBookings();
        setBookings(Array.isArray(refreshed) ? refreshed : []);
      } catch (refreshErr) {
        console.warn("[facilities] Booking created but refresh failed:", refreshErr);
        setRefreshWarning("Booking confirmed, but failed to refresh the schedule. Click Retry to reload.");
      }

      CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        user.role,
        "FACILITY_RESERVED",
        "FACILITY_BOOKING",
        String(created?.id ?? ""),
        `Reserved ${created?.facility_name ?? "facility"} for ${bookingDate} (${startTime} - ${endTime}).`
      ).catch(() => {});

      setSelectedPass(created);
      setShowBookingModal(false);
      setPurpose("");
      setExpectedAttendees(0);
      setSelectedFacilityId(null);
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

  const safeBookings = Array.isArray(bookings) ? bookings : [];

  const filteredBookings = safeBookings.filter((b) => {
    if (selectedCampus === "ALL") return true;
    return b.facility_campus === selectedCampus;
  });

  const filteredFacilities = facilities.filter((f) => {
    if (selectedCampus === "ALL") return true;
    return f.campus === selectedCampus;
  });

  const activeFacilities = filteredFacilities.filter((f) => f.is_active);
  const inactiveFacilities = filteredFacilities.filter((f) => !f.is_active);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="p-6 rounded-2xl bg-gradient-to-r from-cyan-900 via-primary to-blue-900 text-white shadow-md flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center space-x-2">
            <Cpu className="w-6 h-6 text-cyan-400" />
            <h2 className="font-serif font-bold text-xl sm:text-2xl tracking-tight">
              Smart Campus Labs &amp; Facility Hub
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-cyan-100 max-w-2xl">
            Real-time conflict-free reservation system for High-Performance GPU Labs, Hardware Test Benches, and Engineering Auditoriums across Tulu Awulia and Masha campuses.
          </p>
        </div>

        <button
          onClick={() => setShowBookingModal(true)}
          disabled={isLoadingFacilities}
          className="px-4 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 disabled:bg-cyan-600 disabled:opacity-50 text-slate-950 font-bold text-xs sm:text-sm flex items-center space-x-2 transition shadow-lg cursor-pointer"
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
            onClick={() => setSelectedCampus("Masha Campus")}
            className={`px-3 py-1.5 rounded-lg transition ${
              selectedCampus === "Masha Campus"
                ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-bold shadow-xs"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            Masha Campus
          </button>
        </div>
      </div>

      {/* Facilities Loading / Error State */}
      {isLoadingFacilities && (
        <div className="text-center py-8 text-xs text-slate-400 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-primary" />
          Loading facilities…
        </div>
      )}

      {facilitiesError && (
        <div className="text-center py-4 text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950 rounded-2xl border border-red-200 dark:border-red-800 flex flex-col items-center justify-center gap-2">
          <AlertCircle className="w-4 h-4" />
          {facilitiesError}
          <button
            onClick={loadFacilities}
            className="px-3 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Available Labs Showcase Cards */}
      {!isLoadingFacilities && !facilitiesError && (
        <>
          {activeFacilities.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {activeFacilities.slice(0, 3).map((f) => {
                const status = getFacilityStatusForDisplay(f, bookingDate, startTime, endTime, safeBookings);
                const isBooked = status.variant === "booked";
                const isMaintenance = status.variant === "maintenance";

                return (
                  <div
                    key={f.id}
                    className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3"
                  >
                    <div className="flex items-start justify-between">
                      <span className="px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-cyan-50 dark:bg-cyan-950 text-cyan-700 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800">
                        {f.facility_code}
                      </span>
                      {isMaintenance ? (
                        <span className="inline-flex items-center space-x-1 text-[11px] font-bold text-amber-600">
                          <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                          <span>{status.label}</span>
                        </span>
                      ) : isBooked ? (
                        <span className="inline-flex items-center space-x-1 text-[11px] font-bold text-amber-600">
                          <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                          <span>{status.label} ({startTime}–{endTime})</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center space-x-1 text-[11px] font-bold text-emerald-600">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                          <span>{status.label}</span>
                        </span>
                      )}
                    </div>

                    <div>
                      <h4 className="font-serif font-bold text-sm text-slate-900 dark:text-slate-100">{f.name}</h4>
                      <p className="text-xs text-slate-500 mt-1">
                        {f.building ? `${f.building}, ` : ""}{f.room_number ? `Room ${f.room_number}` : "No room assigned"}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">Type: {f.facility_type.replace("_", " ")}</p>
                      {isMaintenance && (
                        <p className="text-xs text-amber-600 mt-1 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          {f.maintenance_reason || `Until ${f.maintenance_until}`}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <span className="flex items-center space-x-1">
                        <Users className="w-3.5 h-3.5" />
                        <span>Max {f.capacity > 0 ? f.capacity : "N/A"} Seats</span>
                      </span>
                      <span className="font-semibold text-primary">{f.campus}</span>
                    </div>
                  </div>
                );
              })}

              {activeFacilities.length === 0 && (
                <div className="md:col-span-3 text-center py-8 text-xs text-slate-400 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
                  No active facilities found for this campus.
                </div>
              )}
            </div>
          )}

          {inactiveFacilities.length > 0 && (
            <div className="mt-4">
              <h4 className="font-semibold text-slate-700 dark:text-slate-300 mb-2">Inactive Facilities</h4>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {inactiveFacilities.map((f) => (
                  <div
                    key={f.id}
                    className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3 opacity-50"
                  >
                    <div className="flex items-start justify-between">
                      <span className="px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                        {f.facility_code}
                      </span>
                      <span className="inline-flex items-center space-x-1 text-[11px] font-bold text-slate-500">
                        <span className="w-2 h-2 rounded-full bg-slate-400" />
                        <span>Inactive</span>
                      </span>
                    </div>
                    <div>
                      <h4 className="font-serif font-bold text-sm text-slate-900 dark:text-slate-100">{f.name}</h4>
                      <p className="text-xs text-slate-500 mt-1">
                        {f.building ? `${f.building}, ` : ""}{f.room_number ? `Room ${f.room_number}` : "No room assigned"}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">Type: {f.facility_type.replace("_", " ")}</p>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <span className="flex items-center space-x-1">
                        <Users className="w-3.5 h-3.5" />
                        <span>Max {f.capacity > 0 ? f.capacity : "N/A"} Seats</span>
                      </span>
                      <span className="font-semibold text-slate-400">{f.campus}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Active Scheduled Bookings */}
      <div className="space-y-3">
        <h4 className="font-serif font-bold text-base text-slate-900 dark:text-slate-100 flex items-center space-x-2">
          <Calendar className="w-5 h-5 text-primary" />
          <span>Facility Schedules &amp; Confirmations</span>
        </h4>

        {isLoadingBookings ? (
          <div className="text-center py-8 text-xs text-slate-400 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-primary" />
            Loading facility bookings…
          </div>
        ) : bookingsError ? (
          <div className="text-center py-4 text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950 rounded-2xl border border-red-200 dark:border-red-800 flex flex-col items-center justify-center gap-2">
            <AlertCircle className="w-4 h-4" />
            {bookingsError}
            <button
              onClick={loadBookings}
              className="px-3 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          </div>
        ) : filteredBookings.length === 0 ? (
          <div className="text-center py-8 text-xs text-slate-400 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
            No bookings for this campus yet. Click <strong>Reserve Lab / Hall</strong> to create one.
          </div>
        ) : null}
        {refreshWarning && (
          <div className="mb-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-800 flex items-center justify-between gap-3">
            <span className="text-xs text-amber-800 dark:text-amber-200">{refreshWarning}</span>
            <button
              onClick={loadBookings}
              className="px-3 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          </div>
        )}
        {filteredBookings.length > 0 && (
          <div className="grid grid-cols-1 gap-3">
              {filteredBookings.map((b) => (
                <div
                  key={b.id}
                  className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center space-x-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-slate-100">{b.facility_name}</span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {b.facility_code}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          b.status === "APPROVED"
                            ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
                            : b.status === "PENDING"
                            ? "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300"
                            : b.status === "REJECTED"
                            ? "bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300"
                            : b.status === "CANCELLED"
                            ? "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                            : "bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300"
                        }`}
                      >
                        {b.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      <span className="font-bold">Purpose:</span> {b.purpose}
                    </p>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                      <span className="flex items-center space-x-1">
                        <Calendar className="w-3.5 h-3.5 text-primary" />
                        <span>{b.date}</span>
                      </span>
                      <span className="flex items-center space-x-1">
                        <Clock className="w-3.5 h-3.5 text-cyan-600" />
                        <span>{b.start_time} - {b.end_time}</span>
                      </span>
                      <span className="flex items-center space-x-1">
                        <Users className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Attendees: <strong className="text-slate-800 dark:text-slate-200">{b.expected_attendees}</strong></span>
                      </span>
                      {b.requester_name && (
                        <span className="flex items-center space-x-1">
                          <span className="w-3.5 h-3.5 text-indigo-600" />
                          <span>Booked by: <strong className="text-slate-800 dark:text-slate-200">{b.requester_name}</strong></span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center space-x-3 self-end sm:self-center">
                    <button
                      onClick={() => setSelectedPass(b)}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 font-bold text-xs flex items-center space-x-1.5 transition cursor-pointer"
                    >
                      <CheckCircle className="w-4 h-4 text-primary" />
                      <span>View Confirmation</span>
                    </button>
                  </div>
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
                {isLoadingFacilities ? (
                  <div className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-primary" />
                    Loading facilities…
                  </div>
                ) : activeFacilities.length === 0 ? (
                  <div className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500">
                    No active facilities available for selected campus.
                  </div>
                ) : (
                  <select
                    value={selectedFacilityId ?? ""}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) {
                        const sel = activeFacilities.find((f) => f.id === Number(val));
                        if (sel) {
                          setSelectedFacilityId(sel.id);
                        }
                      } else {
                        setSelectedFacilityId(null);
                      }
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-medium focus:ring-2 focus:ring-primary"
                  >
                    <option value="">-- Select a facility --</option>
                    {activeFacilities.map((f) => {
                      const status = getFacilityStatusForDisplay(f, bookingDate, startTime, endTime, safeBookings);
                      return (
                        <option key={f.id} value={f.id} disabled={!f.is_active || status.variant === "maintenance"}>
                          {f.name} ({f.facility_code}) - {f.facility_type.replace("_", " ")} - {f.capacity > 0 ? f.capacity : "N/A"} seats {status.variant === "booked" ? `(Booked ${startTime}–${endTime})` : status.variant === "maintenance" ? "(Maintenance)" : ""}
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 dark:text-slate-300">Date</label>
                  <input
                    type="date"
                    value={bookingDate}
                    onChange={(e) => setBookingDate(e.target.value)}
                    min={getLocalDateString()}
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
                <label className="font-bold text-slate-700 dark:text-slate-300">Expected Attendees</label>
                <input
                  type="number"
                  value={expectedAttendees}
                  onChange={(e) => {
                    const val = parseInt(e.target.value, 10);
                    setExpectedAttendees(isNaN(val) ? 0 : Math.max(0, val));
                  }}
                  min={1}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
                {selectedFacilityId && (
                  <p className="text-xs text-slate-500">
                    Max capacity: {facilities.find((f) => f.id === selectedFacilityId)?.capacity ?? "N/A"} seats
                  </p>
                )}
                {selectedFacilityId && facilities.find((f) => f.id === selectedFacilityId)?.capacity === 0 && (
                  <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" />
                    This facility has zero capacity and cannot be booked.
                  </p>
                )}
                {attendeesError && (
                  <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {attendeesError}
                  </p>
                )}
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
                  required
                />
              </div>

              <div className="flex items-center justify-end space-x-3 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowBookingModal(false);
                    setPurpose("");
                    setExpectedAttendees(0);
                    setSelectedFacilityId(null);
                    setAttendeesError(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving || !selectedFacilityId || !purpose.trim() || expectedAttendees < 1 || facilities.find((f) => f.id === selectedFacilityId)?.capacity === 0}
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

      {/* Booking Confirmation Modal */}
      {selectedPass && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-3xl max-w-sm w-full p-6 shadow-2xl border-2 border-primary/40 space-y-4 text-center"
          >
            <div className="flex justify-center">
              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950 text-emerald-600 border border-emerald-200 dark:border-emerald-800">
                <CheckCircle className="w-16 h-16" />
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Booking Confirmation
              </span>
              <h3 className="font-serif font-bold text-base">{selectedPass.facility_name}</h3>
              <p className="text-xs text-primary font-mono font-bold">{selectedPass.facility_code}</p>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800 p-3 rounded-xl text-xs space-y-1.5 text-left font-mono">
              <div>
                <span className="text-slate-500">Holder:</span> <strong className="text-slate-900 dark:text-white">{selectedPass.requester_name ?? "Unknown"}</strong>
              </div>
              <div>
                <span className="text-slate-500">Date:</span> <strong>{selectedPass.date}</strong> ({selectedPass.start_time} - {selectedPass.end_time})
              </div>
              <div>
                <span className="text-slate-500">Attendees:</span> <strong>{selectedPass.expected_attendees}</strong>
              </div>
              <div>
                <span className="text-slate-500">Status:</span> <strong className={(selectedPass.status === "APPROVED" ? "text-emerald-600" : selectedPass.status === "PENDING" ? "text-amber-600" : "text-slate-600") + " font-bold"}>{selectedPass.status}</strong>
              </div>
              <div>
                <span className="text-slate-500">Booking ID:</span> <span className="text-emerald-600 font-bold">#{selectedPass.id}</span>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 text-xs text-slate-500">
                This is a reservation reference. Final access is confirmed by facility staff.
              </div>
            </div>

            <button
              onClick={() => setSelectedPass(null)}
              className="w-full py-2.5 rounded-xl bg-primary text-white font-bold text-xs cursor-pointer shadow-xs"
            >
              Dismiss
            </button>
          </motion.div>
        </div>
      )}
    </div>
  );
}