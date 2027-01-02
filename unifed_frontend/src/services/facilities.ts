// src/services/facilities.ts
// Phase 4: real Django backend wiring. No more localStorage.

import {
  getFacilities,
  getFacilityBookings,
  addFacilityBooking,
  cancelFacilityBooking,
  createFacility as createFacilityRequest,
  updateFacility as updateFacilityRequest,
  deleteFacility as deleteFacilityRequest,
} from './api';
import type { CampusFacility, CreateCampusFacilityInput } from '../types';

export type Facility = CampusFacility & {
  kind: "LAB" | "LECTURE_HALL" | "SEMINAR_ROOM";
  location: string;
};

export type Booking = {
  id: string;
  facilityId: string;
  title: string;
  requesterName: string;
  startsAt: string;
  endsAt: string;
  createdAt: string;
  status: "CONFIRMED" | "CANCELLED";
};

export function isMock(): boolean {
  return false;
}

export function mockNotice(): string {
  return "";
}

const KIND_MAP: Record<string, Facility["kind"]> = {
  LAB: "LAB",
  LECTURE_HALL: "LECTURE_HALL",
  SEMINAR_ROOM: "SEMINAR_ROOM",
  AUDITORIUM: "LECTURE_HALL",
  LIBRARY_CUBICLE: "SEMINAR_ROOM",
  CONFERENCE_ROOM: "SEMINAR_ROOM",
  MEETING_ROOM: "SEMINAR_ROOM",
};

function toFacility(raw: any): Facility {
  const blockNumber = String(raw.block_number ?? raw.blockNumber ?? raw.building ?? "").trim();
  const capacity = Number(raw.capacity ?? 0);
  const rawFloorNumber = raw.floor_number ?? raw.floorNumber;
  const floorNumber = rawFloorNumber === null || rawFloorNumber === undefined
    ? null
    : Number(rawFloorNumber);
  const apparatus = Array.isArray(raw.apparatus)
    ? raw.apparatus.map((item: unknown) => String(item).trim()).filter(Boolean)
    : typeof raw.apparatus === "string"
    ? raw.apparatus.split(",").map((item: string) => item.trim()).filter(Boolean)
    : [];
  const loc = [blockNumber, raw.room_number].filter(Boolean).join(" · ") || raw.campus || "";
  const facilityType = raw.facility_type ?? raw.facilityType;
  const active = raw.is_active ?? raw.isActive;
  return {
    id: String(raw.id),
    facilityCode: String(raw.facility_code ?? raw.facilityCode ?? ""),
    name: raw.name || raw.facility_code || "Unknown",
    facilityType: String(facilityType ?? ""),
    kind: KIND_MAP[facilityType] ?? "LAB",
    location: loc,
    campus: String(raw.campus ?? ""),
    blockNumber,
    floorNumber: floorNumber === null || Number.isFinite(floorNumber) ? floorNumber : null,
    capacity: Number.isFinite(capacity) ? capacity : 0,
    apparatus,
    isActive: active !== false && String(active).toLowerCase() !== "false",
    maintenanceUntil: raw.maintenance_until ?? raw.maintenanceUntil ?? undefined,
    maintenanceReason: raw.maintenance_reason ?? raw.maintenanceReason ?? undefined,
  };
}

function toBooking(raw: any): Booking {
  const startsAt = raw.date && raw.start_time
    ? `${raw.date}T${raw.start_time}`
    : new Date().toISOString();
  const endsAt = raw.date && raw.end_time
    ? `${raw.date}T${raw.end_time}`
    : new Date().toISOString();
  return {
    id: String(raw.id),
    facilityId: String(raw.facility ?? ""),
    title: raw.purpose || "Untitled booking",
 requesterName: raw.requester_name || (typeof raw.requested_by === "object" ? raw.requested_by?.full_name : null) || "Unknown",
    startsAt,
    endsAt,
    createdAt: raw.created_at || new Date().toISOString(),
    status:
      raw.status === "APPROVED" || raw.status === "PENDING"
        ? "CONFIRMED"
        : "CANCELLED",
  };
}

export async function listFacilities(): Promise<Facility[]> {
  const raw = await getFacilities();
  return raw.map(toFacility);
}

export async function createFacility(input: CreateCampusFacilityInput): Promise<Facility> {
  const raw = await createFacilityRequest(input);
  return toFacility(raw);
}

export async function updateFacility(id: string, input: CreateCampusFacilityInput): Promise<Facility> {
  const raw = await updateFacilityRequest(id, input);
  return toFacility(raw);
}

export async function deleteFacility(id: string): Promise<void> {
  await deleteFacilityRequest(id);
}

export async function listBookings(): Promise<Booking[]> {
  const raw = await getFacilityBookings();
  return (raw as any[]).map(toBooking);
}

export type CreateBookingInput = {
  facilityId: string;
  title: string;
  requesterName: string;
  startsAt: string;
  endsAt: string;
};

export type CreateBookingResult =
  | { ok: true; booking: Booking }
  | { ok: false; error: string };

export async function createBooking(input: CreateBookingInput): Promise<CreateBookingResult> {
  try {
    const raw = await addFacilityBooking({
      facility: Number(input.facilityId),
      date: input.startsAt.slice(0, 10),
      start_time: input.startsAt.slice(11, 16),
      end_time: input.endsAt.slice(11, 16),
      purpose: input.title || "Untitled booking",
      expected_attendees: 10,
    } as any);
    return { ok: true, booking: toBooking(raw) };
  } catch (err: any) {
    const detail = err?.response?.data;
    let message = "Booking failed.";
    if (detail && typeof detail === "object") {
      const first = Object.values(detail)[0];
      if (Array.isArray(first)) message = String(first[0]);
      else if (typeof first === "string") message = first;
    } else if (typeof detail === "string") {
      message = detail;
    }
    return { ok: false, error: message };
  }
}

export async function cancelBooking(bookingId: string): Promise<void> {
  await cancelFacilityBooking(bookingId);
}
