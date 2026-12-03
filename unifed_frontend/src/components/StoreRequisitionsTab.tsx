import { FormEvent, useState } from "react";
import { motion } from "motion/react";
import { Boxes, Package, Plus, Printer, X } from "lucide-react";
import type { MaterialRequisition, User } from "../types";
import { UniversitySeal } from "./UniversityHeader";
import { AccessibleModal } from "./AccessibleModal";
import { useStoreRequisitions } from "../hooks/useStoreRequisitions";

interface Props {
  user: User;
  courseCode?: string;
  storeOfficerName?: string; // pass from config/API instead of hardcoding
}

const STATUS_STYLE: Record<string, string> = {
  PENDING_APPROVAL: "bg-amber-100 text-amber-800",
  APPROVED: "bg-blue-100 text-blue-800",
  DISPATCHED: "bg-emerald-100 text-emerald-800",
};

export function StoreRequisitionsTab({ user, courseCode = "Department", storeOfficerName }: Props) {
  const { catalog, requisitions, loading, submitting, submit } = useStoreRequisitions(user, courseCode);
  const [showForm, setShowForm] = useState(false);
  const [voucher, setVoucher] = useState<MaterialRequisition | null>(null);

  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState(5);
  const [urgency, setUrgency] = useState<MaterialRequisition["urgency"]>("ROUTINE");
  const [purpose, setPurpose] = useState("");
  const [remarks, setRemarks] = useState("");

  const openFor = (id = "") => { setItemId(id); setShowForm(true); };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const created = await submit({ itemId, quantity: qty, urgency, purpose, remarks });
    if (created) { setShowForm(false); setRemarks(""); setPurpose(""); }
  };

  const pending = requisitions.filter((r) => r.status === "PENDING_APPROVAL").length;
  const fulfilled = requisitions.filter((r) => r.status === "APPROVED" || r.status === "DISPATCHED").length;

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -15 }}
      key="instructor-store-requisitions-tab" className="space-y-6"
    >
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
            <Boxes className="w-5 h-5 text-amber-600" aria-hidden />
            Laboratory & Course Material Requisitions (የዕቃ መጠየቂያ)
          </h3>
          <p className="text-xs text-slate-500 mt-1 max-w-2xl">
            Submit Model 20 requisitions for lab equipment, exam paper, and teaching aids to Property & Store Administration.
          </p>
        </div>
        <button onClick={() => openFor()} className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5">
          <Plus className="w-4 h-4" aria-hidden /> Submit New Requisition (M20)
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          ["My Total Requisitions", requisitions.length, "text-slate-900"],
          ["Pending Review", pending, "text-amber-600"],
          ["Approved & Dispatched", fulfilled, "text-emerald-600"],
          ["Store Catalog Items", catalog.length, "text-blue-600"],
        ].map(([label, value, color]) => (
          <div key={label as string} className="p-4 bg-white border border-slate-200 rounded-2xl">
            <span className="text-xs text-slate-500">{label}</span>
            <div className={`text-xl font-bold font-mono tabular-nums ${color}`}>{value}</div>
          </div>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h4 className="font-bold text-xs text-slate-800 uppercase tracking-wider font-mono">Requisition History & Status</h4>
          {storeOfficerName && <span className="text-xs text-slate-500 font-mono">Store Officer: {storeOfficerName}</span>}
        </div>

        {loading ? (
          <div className="p-8 text-center text-slate-500 text-xs" role="status">Loading requisitions…</div>
        ) : requisitions.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-xs">No requisitions yet. Click “Submit New Requisition”.</div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {requisitions.map((req) => (
              <li key={req.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-slate-900">{req.requisitionNumber}</span>
                    <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-slate-100 text-slate-700">{req.urgency}</span>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-mono font-bold ${STATUS_STYLE[req.status] ?? "bg-red-100 text-red-800"}`}>{req.status}</span>
                  </div>
                  <div className="font-semibold text-slate-800">{req.purpose}</div>
                  <div className="text-slate-500">
                    {req.items.map((i) => `${i.itemName} (${i.quantityRequested} ${i.unit})`).join(", ")} · {req.requestedDate}
                    {req.dispatchVoucherNumber && <span className="text-emerald-700 font-bold font-mono"> · Issue Note: {req.dispatchVoucherNumber}</span>}
                  </div>
                </div>
                <button onClick={() => setVoucher(req)} className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 font-semibold flex items-center gap-1 shrink-0">
                  <Printer className="w-3.5 h-3.5" aria-hidden /> Official Voucher
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <h4 className="font-bold text-xs text-slate-800 uppercase tracking-wider font-mono flex items-center gap-1.5">
          <Package className="w-4 h-4 text-primary" aria-hidden /> Available Store Catalog Items (የሚገኙ እቃዎች)
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {catalog.map((item) => (
            <div key={item.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="font-bold text-slate-900">{item.itemCode}</span>
                  <span className={item.quantityInStock > 0 ? "text-emerald-700 font-bold" : "text-red-600 font-bold"}>
                    {item.quantityInStock} {item.unit} in stock
                  </span>
                </div>
                <h5 className="font-semibold text-xs text-slate-800 mt-1 truncate">{item.name}</h5>
                <p className="text-xs text-slate-500 truncate">{item.warehouseLocation}</p>
              </div>
              <button
                disabled={item.quantityInStock < 1}
                onClick={() => openFor(item.id)}
                className="w-full py-1.5 mt-2 bg-slate-200 hover:bg-slate-300 disabled:opacity-50 text-slate-800 rounded-lg text-xs font-bold flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden /> Request This Item
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* New requisition */}
      <AccessibleModal open={showForm} title="Submit Material Requisition (Model 20)" onClose={() => setShowForm(false)}>
        <div className="university-gradient p-5 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Package className="w-5 h-5 text-amber-400" aria-hidden />
            <div>
              <h3 className="font-bold text-sm">Submit Material Requisition (Model 20)</h3>
              <p className="text-xs text-amber-300 font-mono">የዕቃ መጠየቂያ እና ማዘዣ</p>
            </div>
          </div>
          <button onClick={() => setShowForm(false)} aria-label="Close requisition form" className="p-1 rounded-lg text-slate-300 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="p-6 space-y-4 text-xs">
          <div className="space-y-1">
            <label htmlFor="req-item" className="font-bold text-slate-800">Select Item From University Store *</label>
            <select id="req-item" required value={itemId} onChange={(e) => setItemId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
              <option value="">-- Choose item --</option>
              {catalog.map((it) => (
                <option key={it.id} value={it.id} disabled={it.quantityInStock < 1}>
                  {it.itemCode} - {it.name} (Stock: {it.quantityInStock} {it.unit})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="req-qty" className="font-bold text-slate-800">Quantity Required *</label>
              <input id="req-qty" type="number" min={1} required value={qty} onChange={(e) => setQty(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono" />
            </div>
            <div className="space-y-1">
              <label htmlFor="req-urgency" className="font-bold text-slate-800">Urgency Level *</label>
              <select id="req-urgency" value={urgency} onChange={(e) => setUrgency(e.target.value as any)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50">
                <option value="ROUTINE">Routine Academic</option>
                <option value="URGENT">Urgent (Lab Session)</option>
                <option value="CRITICAL">Critical (Final Exam/Accreditation)</option>
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="req-purpose" className="font-bold text-slate-800">Purpose / Course / Lab Justification *</label>
            <input id="req-purpose" type="text" required placeholder={`e.g. ${courseCode} Embedded Hardware Lab`} value={purpose} onChange={(e) => setPurpose(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50" />
          </div>
          <div className="space-y-1">
            <label htmlFor="req-remarks" className="font-bold text-slate-800">Additional Remarks / Delivery Instructions</label>
            <textarea id="req-remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50" />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-bold">Cancel</button>
            <button type="submit" disabled={submitting} className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white font-bold">
              {submitting ? "Sending…" : "Send to Store Manager"}
            </button>
          </div>
        </form>
      </AccessibleModal>

      {/* Voucher — print CSS isolates ONLY the voucher */}
      <AccessibleModal open={!!voucher} title="Official Model 20 / 22 Material Voucher" onClose={() => setVoucher(null)} maxWidth="max-w-2xl">
        <style>{`@media print{body *{visibility:hidden}#voucher-print,#voucher-print *{visibility:visible}#voucher-print{position:absolute;inset:0;max-height:none!important;overflow:visible!important}.no-print{display:none!important}}`}</style>
        {voucher && (
          <>
            <div className="no-print bg-slate-900 text-white p-4 flex items-center justify-between">
              <span className="font-bold text-sm flex items-center gap-2"><Printer className="w-5 h-5 text-amber-400" aria-hidden /> Official Model 20 / 22 Material Voucher</span>
              <div className="flex items-center gap-2">
                <button onClick={() => window.print()} className="px-3 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg text-xs font-bold">Print Voucher</button>
                <button onClick={() => setVoucher(null)} aria-label="Close voucher" className="p-1 text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
              </div>
            </div>
            <div id="voucher-print" className="p-8 space-y-6 max-h-[75vh] overflow-y-auto text-xs font-serif">
              <div className="text-center space-y-1 border-b-2 border-slate-900 pb-4">
                <div className="flex justify-center mb-2"><UniversitySeal className="w-12 h-12" /></div>
                <h2 className="font-bold text-sm tracking-wide uppercase">Federal Democratic Republic of Ethiopia</h2>
                <h3 className="font-bold text-base">MEKDELA AMBA UNIVERSITY</h3>
                <p className="italic">Property Administration & Store Directorate</p>
                <div className="inline-block border border-slate-900 px-3 py-1 rounded mt-2 font-mono font-bold bg-slate-50">MODEL 20: MATERIAL REQUISITION & ISSUE VOUCHER</div>
              </div>
              <div className="grid grid-cols-2 gap-4 font-sans">
                <div className="space-y-0.5">
                  <div><strong>Requisition No:</strong> <span className="font-mono">{voucher.requisitionNumber}</span></div>
                  <div><strong>Issue Note:</strong> <span className="font-mono font-bold">{voucher.dispatchVoucherNumber || "M22-PENDING"}</span></div>
                  <div><strong>Department:</strong> {voucher.department}</div>
                </div>
                <div className="text-right space-y-0.5">
                  <div><strong>Date:</strong> <span className="font-mono">{voucher.requestedDate}</span></div>
                  <div><strong>Requester:</strong> {voucher.requesterName}</div>
                  <div><strong>Status:</strong> <span className="font-mono font-bold uppercase">{voucher.status}</span></div>
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg font-sans"><strong>Purpose:</strong> {voucher.purpose}</div>
              <table className="w-full text-left border border-slate-300 font-sans">
                <thead className="bg-slate-100 font-mono uppercase border-b border-slate-300">
                  <tr>
                    <th scope="col" className="py-2 px-3 border-r border-slate-300">Item Code</th>
                    <th scope="col" className="py-2 px-3 border-r border-slate-300">Description</th>
                    <th scope="col" className="py-2 px-3 border-r border-slate-300 text-right">Qty Requested</th>
                    <th scope="col" className="py-2 px-3 text-right">Qty Issued</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {voucher.items.map((item, idx) => (
                    <tr key={idx}>
                      <td className="py-2 px-3 border-r border-slate-300 font-mono font-bold">{item.itemCode}</td>
                      <td className="py-2 px-3 border-r border-slate-300">{item.itemName}</td>
                      <td className="py-2 px-3 border-r border-slate-300 text-right font-mono">{item.quantityRequested} {item.unit}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold">
                        {voucher.status === "APPROVED" || voucher.status === "DISPATCHED" ? item.quantityRequested : 0} {item.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </AccessibleModal>
    </motion.div>
  );
}