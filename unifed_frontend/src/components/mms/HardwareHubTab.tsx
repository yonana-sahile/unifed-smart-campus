import { useState } from "react";
import { Cctv } from "lucide-react";
import { User } from "../../types";
import { SmartCampusHardwareHub } from "../SmartCampusHardwareHub";
import { SecurityCameraFeed } from "./SecurityCameraFeed";
import DemoSimulationModal from "../iot/DemoSimulationModal";

export function HardwareHubTab({ user }: { user: User }) {
  const [isDemoOpen, setIsDemoOpen] = useState(false);

  return (
    <div className="space-y-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4.5 text-white flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-md">
        <div className="space-y-1">
          <div className="flex items-center space-x-2.5">
            <Cctv className="w-5 h-5 text-amber-400" />
            <h3 className="font-bold text-sm text-slate-100">
              Property Administration · Fixed Asset Physical Hardware & IoT Telemetry
            </h3>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            Unified institutional surveillance cameras, turnstiles, biometric scanners, and IoT environmental micro-sensors registered as capital university property. Real-time RTSP AI video streams, telemetry sensors, and automated safety relays.
          </p>
        </div>
        <div className="flex items-center space-x-2 shrink-0">
          <span className="text-[11px] font-mono px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/30">
            ● ACTIVE HARDWARE ASSETS
          </span>
          <button
            type="button"
            onClick={() => setIsDemoOpen(true)}
            className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition cursor-pointer"
          >
            Demo
          </button>
        </div>
      </div>

      <SmartCampusHardwareHub user={user} />
      <SecurityCameraFeed />
      <DemoSimulationModal isOpen={isDemoOpen} onClose={() => setIsDemoOpen(false)} />
    </div>
  );
}