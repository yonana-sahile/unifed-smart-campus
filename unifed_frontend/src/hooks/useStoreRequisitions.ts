import { useCallback, useEffect, useState } from "react";
import type { MaterialInventoryItem, MaterialRequisition, User } from "../types";
import { CampusDatabase } from "../services/api";
import { notify } from "../utils/notify";

interface SubmitInput {
  itemId: string;
  quantity: number;
  urgency: MaterialRequisition["urgency"];
  purpose: string;
  remarks?: string;
}

export function useStoreRequisitions(user: User, fallbackPurposeCode: string) {
  const [catalog, setCatalog] = useState<MaterialInventoryItem[]>([]);
  const [requisitions, setRequisitions] = useState<MaterialRequisition[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [reqs, items] = await Promise.all([
        CampusDatabase.getMaterialRequisitions().catch(() => []),
        Promise.resolve(CampusDatabase.getInventoryItems()),
      ]);
      // Only the instructor's own requisitions — no loose department substring match.
      setRequisitions((Array.isArray(reqs) ? reqs : []).filter((r) => r.requesterId === user.id));
      setCatalog(Array.isArray(items) ? items : []);
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    refresh();
    window.addEventListener("uscms_requisitions_changed", refresh);
    window.addEventListener("uscms_inventory_changed", refresh);
    return () => {
      window.removeEventListener("uscms_requisitions_changed", refresh);
      window.removeEventListener("uscms_inventory_changed", refresh);
    };
  }, [refresh]);

  const submit = async (input: SubmitInput): Promise<MaterialRequisition | null> => {
    const item = catalog.find((i) => i.id === input.itemId);
    if (!item) {
      notify.warning("Choose an item", "Select an item from the store catalog.");
      return null;
    }
    if (input.quantity < 1) {
      notify.warning("Invalid quantity", "Quantity must be at least 1.");
      return null;
    }
    if (input.quantity > item.quantityInStock) {
      notify.warning("Exceeds stock", `Only ${item.quantityInStock} ${item.unit} in stock.`);
      return null;
    }

    const req: MaterialRequisition = {
      id: "REQ_" + Date.now(),
      requisitionNumber: `REQ-${new Date().getFullYear()}-${Math.floor(Math.random() * 9000 + 1000)}`,
      requesterId: user.id,
      requesterName: user.fullName,
      requesterRole: user.role,
      department: user.department || "—",
      requestedDate: new Date().toISOString().split("T")[0],
      urgency: input.urgency,
      purpose: input.purpose.trim() || `Course Materials for ${fallbackPurposeCode}`,
      items: [{
        itemId: item.id, itemCode: item.itemCode, itemName: item.name,
        quantityRequested: input.quantity, unit: item.unit,
      }],
      status: "PENDING_APPROVAL",
      remarks: input.remarks?.trim() || undefined,
    };

    setSubmitting(true);
    try {
      await CampusDatabase.addMaterialRequisition(req); // awaited, errors surfaced
      await CampusDatabase.addAuditLog(
        user.id, user.fullName, "INSTRUCTOR", "Submit Store Requisition", "MaterialRequisition", req.id,
        `Submitted Model 20 Requisition ${req.requisitionNumber} for ${item.name} (${input.quantity} ${item.unit}).`
      );
      setRequisitions((prev) => [req, ...prev]);
      notify.success("Requisition submitted", `${req.requisitionNumber} · PENDING_APPROVAL`);
      return req;
    } catch (err: any) {
      notify.error("Failed to submit requisition", err?.message ?? "Unknown error");
      return null;
    } finally {
      setSubmitting(false);
    }
  };

  return { catalog, requisitions, loading, submitting, submit, refresh };
}