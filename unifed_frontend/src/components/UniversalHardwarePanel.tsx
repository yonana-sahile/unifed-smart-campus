import { useCallback, useEffect, useState } from "react";
import { iot, streamSrc } from "../../services/iotApi";

const box = "rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900";
const card = "space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-900";
const FIELDS = ["name", "device_code", "category", "device_type", "protocol", "campus", "location"];
const NUMBERS = ["critical_min", "threshold_min", "threshold_max", "critical_max"];

function fromSample(data: any, path = ""): any[] {
  if (data && typeof data === "object")
    return Object.entries(data).filter(([k]) => k !== "token" && k !== "device_code")
      .flatMap(([k, v]) => fromSample(v, path ? `${path}.${k}` : k));
  return path && data !== null ? [{ value_path: path, metric_name: path.replace(/\./g, "_"), unit: "" }] : [];
}
const mapText = (m: any) => Object.entries(m || {}).map(([k, v]) => `${k}=${v}`).join(",");

const LINKS: Record<string, string[]> = {
  camera: ["url", "username", "password"],
  http: ["url", "auth", "username", "password", "api_key", "header_name", "interval"],
  mqtt: ["host", "port", "topic", "username", "password"],
  modbus: ["host", "port", "registers", "interval"],
  serial: ["port", "baud", "interval"],
  plugin: ["plugin", "address", "username", "password", "interval"],
};

function initialLink(device: any): any {
  if (device.stream_config?.url) return { ...device.stream_config, type: "camera" };
  const c = device.control_config?.connection ?? {};
  const registers = Object.entries(c.registers ?? {}).map(([k, r]: [string, any]) => `${k}=${r.address}:${r.scale ?? 1}`).join(",");
  return { ...c, registers };
}

function DeviceForm({ device, done }: { device: any; done: (saved: boolean) => void }) {
  const [f, setF] = useState<any>(() => Object.fromEntries(FIELDS.map((k) => [k, device.id ? device[k] : k === "protocol" ? "HTTP" : ""])));
  const [maps, setMaps] = useState<any[]>(() =>
    [device.mapping_config?.mappings ?? device.mapping_config ?? []].flat()
      .filter((m: any) => m.value_path).map((m: any) => ({ ...m, map: mapText(m.value_map) })));
  const [control, setControl] = useState(JSON.stringify(device.control_config ?? {}, null, 2));
  const [stream, setStream] = useState(JSON.stringify(device.stream_config ?? {}, null, 2));
  const [sample, setSample] = useState("");
  const [link, setLink] = useState<any>(() => initialLink(device));
  const [error, setError] = useState("");
  const [cmd, setCmd] = useState({ label: "", protocol: "MQTT", target: "", payload: "" });
  function addCommand() {
    try {
      if (!cmd.label || !cmd.target) return setError("A command needs a name and a topic or URL.");
      const c = JSON.parse(control);
      let payload: unknown = { command: cmd.payload };
      try { const parsed = JSON.parse(cmd.payload); if (parsed && typeof parsed === "object") payload = parsed; } catch { /* plain word */ }
      c.protocol = cmd.protocol;
      c[cmd.protocol === "MQTT" ? "topic" : "url"] = cmd.target;
      c.commands = { ...c.commands, [cmd.label]: { label: cmd.label, payload } };
      setControl(JSON.stringify(c, null, 2));
      setError("");
    } catch { setError("Control config is not valid JSON."); }
  }
  const patch = (i: number, key: string, v: string) => setMaps(maps.map((m, j) => (j === i ? { ...m, [key]: v } : m)));

  async function save() {
    try {
      const mapping_config = maps.map(({ map, ...m }) => {
        for (const k of NUMBERS) m[k] = m[k] === "" || m[k] == null ? null : Number(m[k]);
        m.value_map = Object.fromEntries(String(map || "").split(",").filter((p) => p.includes("="))
          .map((p) => { const [k, v] = p.split("="); return [k.trim().toLowerCase(), Number(v)]; }));
        return m;
      });
      const controlConfig = JSON.parse(control);
      let streamConfig = JSON.parse(stream);
      const { type, registers, ...rest } = link;
      delete controlConfig.connection;
      if (type === "camera") {
        streamConfig = { ...streamConfig, protocol: "MJPEG", url: rest.url, username: rest.username, password: rest.password };
      } else if (type) {
        const values = Object.fromEntries(LINKS[type].filter((k) => k !== "registers").map((k) => [k, rest[k]]));
        controlConfig.connection = { type, ...values };
        if (type === "modbus") controlConfig.connection.registers = Object.fromEntries(
          String(registers || "").split(",").filter((p) => p.includes("=")).map((p) => {
            const [name, spec] = p.split("=");
            const [address, scale] = spec.split(":");
            return [name.trim(), { address: Number(address), scale: Number(scale || 1) }];
          }));
      }
      await iot(device.id ? `/devices/${device.id}/` : "/devices/", device.id ? "PATCH" : "POST",
        { ...f, mapping_config, control_config: controlConfig, stream_config: streamConfig });
      done(true);
    } catch (e: any) { setError(e.message); }
  }

  return (
    <div className={card}>
      <div className="grid gap-2 sm:grid-cols-4">
        {FIELDS.map((k) => <input key={k} aria-label={k} placeholder={k} className={box} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} />)}
      </div>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Connection type" className={box} value={link.type ?? ""} onChange={(e) => setLink({ type: e.target.value })}>
          <option value="">Device sends data itself</option>
          <option value="camera">Camera (MJPEG)</option>
          <option value="http">Read from HTTP address</option>
          <option value="mqtt">MQTT topic</option>
          <option value="modbus">Modbus TCP</option>
          <option value="serial">Serial / USB / RS-485 (on gateway)</option>
          <option value="plugin">Plugin (other protocol)</option>
        </select>
        {(LINKS[link.type] ?? []).map((k) => (
          <input key={k} aria-label={k} type={k === "password" || k === "api_key" ? "password" : "text"} className={box}
            placeholder={k === "registers" ? "voltage=0:0.1,current=1:1" : k === "interval" ? "seconds (10)" : k === "auth" ? "auth: basic, digest, bearer, apikey or blank" : k}
            value={link[k] ?? ""} onChange={(e) => setLink({ ...link, [k]: e.target.value })} />
        ))}
      </div>
      <textarea aria-label="Sample JSON" placeholder="Paste one sample JSON message" className={`${box} w-full`} value={sample} onChange={(e) => setSample(e.target.value)} />
      <button className={box} onClick={() => { try { setMaps(fromSample(JSON.parse(sample))); setError(""); } catch { setError("Sample is not valid JSON."); } }}>Build mapping (replaces rows)</button>
      {maps.map((m, i) => (
        <div key={m.value_path} className="flex flex-wrap items-center gap-1">
          <b>{m.value_path}</b>
          {["metric_name", "unit", ...NUMBERS, "map"].map((k) => (
            <input key={k} aria-label={`${m.value_path} ${k}`} className={`${box} w-28`} placeholder={k === "map" ? "open=1,closed=0" : k}
              value={m[k] ?? ""} onChange={(e) => patch(i, k, e.target.value)} />
          ))}
          <select aria-label={`${m.value_path} kind`} className={box} value={m.kind ?? ""} onChange={(e) => patch(i, "kind", e.target.value)}>
            <option value="">Number</option><option value="event">Text event (RFID, barcode)</option>
          </select>
          <button className={box} onClick={() => setMaps(maps.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <select aria-label="Command protocol" className={box} value={cmd.protocol} onChange={(e) => setCmd({ ...cmd, protocol: e.target.value })}>
          <option>MQTT</option><option>HTTP</option>
        </select>
        {(["label", "target", "payload"] as const).map((k) => (
          <input key={k} aria-label={`command ${k}`} className={box} value={cmd[k]} onChange={(e) => setCmd({ ...cmd, [k]: e.target.value })}
            placeholder={k === "label" ? "Button name" : k === "target" ? "MQTT topic or URL" : "Value, e.g. open"} />
        ))}
        <button className={box} onClick={addCommand}>Add command button</button>
      </div>
      <label className="block">Control config<textarea rows={4} className={`${box} w-full font-mono`} value={control} onChange={(e) => setControl(e.target.value)} /></label>
      <label className="block">Camera stream config<textarea rows={3} className={`${box} w-full font-mono`} value={stream} onChange={(e) => setStream(e.target.value)} /></label>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button className={box} onClick={save}>Save device</button> <button className={box} onClick={() => done(false)}>Cancel</button>
    </div>
  );
}

function Camera({ path }: { path: string }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  if (!src) return <button className={box} onClick={() => setSrc(streamSrc(path))}>View camera</button>;
  return (
    <div>
      {failed ? <p role="alert">Stream unavailable. Check the camera, proxy or relay.</p>
        : <img src={src} alt="Camera stream" className="aspect-video w-full bg-black object-contain" onError={() => setFailed(true)} />}
      <button className={box} onClick={() => { setSrc(""); setFailed(false); }}>Close</button>
    </div>
  );
}

export function UniversalHardwarePanel() {
  const [data, setData] = useState<any>({ devices: [], alerts: [], rules: [], logs: [], staff: false, adapters: {} });
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<any>(null);
  const [rule, setRule] = useState<any>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const me = await iot("/adapters/");
      const [devices, alerts, rules, logs] = await Promise.all([
        iot(`/devices/?search=${encodeURIComponent(search)}`), iot("/alerts/"), iot("/rules/"),
        me.is_staff ? iot("/command-logs/") : Promise.resolve([]),
      ]);
      setData({ devices, alerts, rules, logs, staff: me.is_staff, adapters: me.adapters });
      setError("");
    } catch (e: any) { setError(`Backend unreachable or refused: ${e.message}. Data shown may be old.`); }
  }, [search]);
  useEffect(() => { load(); const t = setInterval(load, 7000); return () => clearInterval(t); }, [load]);

  async function act(path: string, method = "POST", body: unknown = {}) {
    try { await iot(path, method, body); setNote("Done."); await load(); }
    catch (e: any) { setNote(e.message); }
  }
  const { devices, alerts, rules, logs, staff, adapters } = data;
  const commandsOf = (id: any) => devices.find((d: any) => String(d.id) === String(id))?.control_config?.commands ?? {};

  function saveRule() {
    const { id, command, ...r } = rule;
    const send = r.action_type === "SEND_COMMAND";
    act(id ? `/rules/${id}/` : "/rules/", id ? "PATCH" : "POST", {
      ...r, action_target_device: send ? r.action_target_device : null,
      ...(command ? { action_payload: commandsOf(r.action_target_device)[command]?.payload ?? {} } : {}),
    }).then(() => setRule(null));
  }
  const pick = (key: string, label: string, options: any[][]) => (
    <select aria-label={label} className={box} value={rule[key] ?? ""} onChange={(e) => setRule({ ...rule, [key]: e.target.value })}>
      <option value="">{label}</option>
      {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  );
  const ids = devices.map((d: any) => [d.id, d.name]);

  return (
    <div className="space-y-3">
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {note && <p role="status" className="text-xs">{note}</p>}
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search devices" placeholder="Search devices" className={box} value={search} onChange={(e) => setSearch(e.target.value)} />
        {staff && <button className={box} onClick={() => setEditing({})}>Add device</button>}
        {staff && <button className={box} onClick={() => act("/simulation/toggle/")}>Run safe simulation</button>}
      </div>
      {staff && <p className="text-xs text-slate-500">{Object.entries(adapters).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>}
      {editing && <DeviceForm key={editing.id ?? "new"} device={editing} done={(ok) => { setEditing(null); if (ok) load(); }} />}
      <div className="grid gap-3 md:grid-cols-2">
        {devices.map((d: any) => (
          <div key={d.id} className={card}>
            <b>{d.name}</b> · {d.location} · {d.last_seen ? `seen ${new Date(d.last_seen).toLocaleString()}` : "never seen"}
            {d.readings?.map((r: any) => <p key={r.metric_name} className={r.status === "NORMAL" ? "" : "font-bold text-red-700"}>{r.metric_name}: {r.value} {r.unit} ({r.status})</p>)}
            {d.stream_url && <Camera path={d.stream_url} />}
            {staff && <div className="flex flex-wrap gap-1">
              {Object.entries(d.control_config?.commands ?? {}).map(([name, c]: [string, any]) => (
                <button key={name} className={box} onClick={() => window.confirm(`Send ${name} to ${d.name}?`) && act(`/devices/${d.id}/command/`, "POST", { command: name })}>{c.label ?? name}</button>
              ))}
              <button className={box} onClick={() => setEditing(d)}>Edit</button>
              <button className={box} onClick={async () => { try { window.prompt("Device token", (await iot(`/devices/${d.id}/credentials/`)).device_token); } catch (e: any) { setNote(e.message); } }}>Token</button>
              <button className={box} onClick={() => window.confirm(`Delete ${d.name} and its history?`) && act(`/devices/${d.id}/`, "DELETE")}>Delete</button>
            </div>}
          </div>
        ))}
      </div>
      <div className={card}>
        <b>Alerts</b>
        {alerts.slice(0, 20).map((a: any) => <p key={a.id}>{a.severity} · {a.device_name}: {a.title} {a.is_acknowledged ? "(acknowledged)" : <button className={box} onClick={() => act(`/alerts/${a.id}/acknowledge/`)}>Acknowledge</button>}</p>)}
      </div>
      <div className={card}>
        <b>Automation rules</b>
        {rules.map((r: any) => (
          <p key={r.id}>{r.name}: if {r.condition_device_name} {r.condition_metric} {r.condition_operator} {r.condition_value} ({r.is_active ? "on" : "off"}){" "}
            {staff && <><button className={box} onClick={() => act(`/rules/${r.id}/`, "PATCH", { is_active: !r.is_active })}>Turn {r.is_active ? "off" : "on"}</button>{" "}
              <button className={box} onClick={() => setRule(r)}>Edit</button></>}
          </p>
        ))}
        {staff && !rule && <button className={box} onClick={() => setRule({ condition_operator: ">", action_type: "CREATE_ALERT", cooldown_seconds: 300 })}>Add rule</button>}
        {rule && <div className="flex flex-wrap gap-1">
          {["name", "condition_metric", "condition_value", "cooldown_seconds"].map((k) => <input key={k} aria-label={k} placeholder={k} className={box} value={rule[k] ?? ""} onChange={(e) => setRule({ ...rule, [k]: e.target.value })} />)}
          {pick("condition_device", "When device", ids)}
          {pick("condition_operator", "Operator", [">", "<", "==", ">="].map((o) => [o, o]))}
          {pick("action_type", "Action", [["CREATE_ALERT", "Alert"], ["SEND_COMMAND", "Command"]])}
          {rule.action_type === "SEND_COMMAND" && <>{pick("action_target_device", "Target", ids)}{pick("command", "Command (blank keeps saved)", Object.keys(commandsOf(rule.action_target_device)).map((c) => [c, c]))}</>}
          <button className={box} onClick={saveRule}>Save rule</button><button className={box} onClick={() => setRule(null)}>Cancel</button>
        </div>}
      </div>
      {staff && <div className={card}><b>Command log</b>{logs.slice(0, 10).map((l: any) => <p key={l.id}>{l.device_name} {l.command}: {l.status} by {l.initiated_by}</p>)}</div>}
    </div>
  );
}