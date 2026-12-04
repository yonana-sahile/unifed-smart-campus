import { useState, useEffect, useRef, useMemo, memo, lazy, Suspense, FormEvent } from "react";
import type { User, ZoomClassSession } from "../types";
import {
  CampusDatabase,
  requestZoomSessionJoin,
  getMyZoomAdmission,
  getZoomWaitingRoom,
  admitZoomStudent,
  rejectZoomStudent,
  getJaasMeetingToken,
  postZoomChat,
  attendZoomClass,
  leaveZoomClass,
  setZoomHand,
  lowerZoomHands,
} from "../services/api";

import type { ZoomClassAdmission, JaasMeetingCredentials } from "../services/api";
import {
  Mic, MicOff, Video, VideoOff, MonitorUp, Users, MessageSquare, Hand, X, Copy,
  Check, ExternalLink, ShieldCheck, CircleDot, Send,
  PhoneOff, LayoutGrid, Presentation, PenTool, FileText, Eye, EyeOff,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

// Heavy parts are loaded only when needed, so the classroom opens fast.
const JaaSMeeting = lazy(() =>
  import("@jitsi/react-sdk").then((m) => ({ default: m.JaaSMeeting }))
);
const WhiteboardCanvas = lazy(() =>
  import("./WhiteboardCanvas").then((m) => ({ default: m.WhiteboardCanvas }))
);
const LoadingBox = ({ text }: { text: string }) => (
  <div className="flex h-full w-full items-center justify-center text-xs text-slate-400">{text}</div>
);

const formatClock = (totalSec: number) => {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = mins.toString().padStart(2, "0");
  const ss = secs.toString().padStart(2, "0");
  return hrs > 0 ? `${hrs.toString().padStart(2, "0")}:${mm}:${ss}` : `${mm}:${ss}`;
};

// Ticks every second by itself, so the big modal (and the video) don't re-render.
const ElapsedClock = memo(function ElapsedClock({ startedAt }: { startedAt: number }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    setSec(Math.floor((Date.now() - startedAt) / 1000));
    const t = window.setInterval(
      () => setSec(Math.floor((Date.now() - startedAt) / 1000)),
      1000
    );
    return () => window.clearInterval(t);
  }, [startedAt]);
  return <>{formatClock(sec)}</>;
});

const apiErrorMessage = (error: any, fallback: string) =>
  error?.response?.data?.detail ||
  error?.response?.data?.error ||
  error?.message ||
  fallback;

interface JitsiParticipantSummary {
  id: string;
  displayName: string;
  role: string;
  avatarUrl?: string;
  isMuted: boolean | null;
  isVideoMuted: boolean | null;
}

const getParticipantAvatarUrl = (participant: any): string | undefined => {
  const avatarUrl = participant?.avatarURL ?? participant?.avatarUrl;
  return typeof avatarUrl === "string" && avatarUrl.trim()
    ? avatarUrl
    : undefined;
};

const getParticipantInitials = (displayName: string) =>
  displayName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("") || "?";

function ParticipantAvatar({
  displayName,
  avatarUrl,
  size = "regular",
}: {
  displayName: string;
  avatarUrl?: string;
  size?: "regular" | "small";
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  return (
    <div className={`relative flex ${size === "small" ? "h-9 w-9" : "h-11 w-11"} shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-gradient-to-br from-indigo-500/80 to-cyan-600/80 text-xs font-bold text-white shadow-inner`}>
      <span>{getParticipantInitials(displayName)}</span>
      {avatarUrl && !imageFailed && (
        <img
          src={avatarUrl}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => setImageFailed(true)}
        />
      )}
    </div>
  );
}

interface ZoomClassroomModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: ZoomClassSession;
  currentUser: User;
  onSessionUpdated?: (updated: ZoomClassSession) => void;
}
export function ZoomClassroomModal({
  isOpen,
  onClose,
  session: initialSession,
  currentUser,
  onSessionUpdated,
}: ZoomClassroomModalProps) {
  console.log("[ZOOM DEBUG] Modal received session:", {
    id: initialSession?.id,
    title: initialSession?.title,
    fullSession: initialSession,
  });

  const [session, setSession] = useState<ZoomClassSession>(initialSession);
  const isInstructor =
    currentUser.role === "INSTRUCTOR" || currentUser.role === "DEPARTMENT_HEAD";
  // ---------- Waiting room state ----------
  const [admissionStatus, setAdmissionStatus] = useState<
    "NOT_REQUESTED" | "WAITING" | "ADMITTED" | "REJECTED"
  >("NOT_REQUESTED");
  const [waitingAdmissions, setWaitingAdmissions] = useState<ZoomClassAdmission[]>([]);
  const [isAdmissionLoading, setIsAdmissionLoading] = useState(false);
  const [admissionError, setAdmissionError] = useState<string | null>(null);
  const [processingAdmissionId, setProcessingAdmissionId] = useState<number | null>(null);

// ---------- Media state ----------
const [isMuted, setIsMuted] = useState(true);
const [isVideoOn, setIsVideoOn] = useState(false);
const [isScreenSharing, setIsScreenSharing] = useState(false);
  // ---------- Recording state ----------
  const [isRecording, setIsRecording] = useState(false);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [isUploadingRecording, setIsUploadingRecording] = useState(false);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [recordingBlob, setRecordingBlob] = useState<Blob | null>(null);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);

  const [isHandRaised, setIsHandRaised] = useState(false);
  const [viewMode, setViewMode] = useState<"speaker" | "gallery" | "whiteboard">("speaker");
  const [activeDrawer, setActiveDrawer] = useState<"chat" | "participants" | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [floatingEmojis, setFloatingEmojis] = useState<
    { id: number; emoji: string; left: number }[]
  >([]);

  // In-app notices / confirmations (replace alert() and confirm()).
  const [notice, setNotice] = useState<string | null>(null);
  const [showEndConfirm, setShowEndConfirm] = useState(false);

  // PDF Presenter state
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfName, setPdfName] = useState<string>("");
  const pdfInputRef = useRef<HTMLInputElement>(null);

  // Jitsi live video state
  const [showJitsi, setShowJitsi] = useState(true);
  const [jitsiOpenCount, setJitsiOpenCount] = useState(0);
  const [jitsiReady, setJitsiReady] = useState(false);
  const [jaasCredentials, setJaasCredentials] = useState<JaasMeetingCredentials | null>(null);
  const [isJaasTokenLoading, setIsJaasTokenLoading] = useState(false);
  const [jaasTokenError, setJaasTokenError] = useState<string | null>(null);
  const [jaasRetryCount, setJaasRetryCount] = useState(0);
  const [isLocalPreviewVisible, setIsLocalPreviewVisible] = useState(true);

  const jitsiCleanupRef = useRef<(() => void) | null>(null);
  const jitsiApiRef = useRef<any>(null);
  const onApiReadyRef = useRef<(api: any) => void>(() => {});
  const [jitsiParticipants, setJitsiParticipants] = useState<JitsiParticipantSummary[]>([]);
  const [jitsiParticipantsLoaded, setJitsiParticipantsLoaded] = useState(false);
  const [isJitsiModerator, setIsJitsiModerator] = useState(false);
  const jitsiLocalParticipantIdRef = useRef<string | null>(null);
  const [jitsiLocalParticipantId, setJitsiLocalParticipantId] = useState<string | null>(null);
  const remoteJitsiParticipants = jitsiLocalParticipantId
    ? jitsiParticipants.filter((participant) => participant.id !== jitsiLocalParticipantId)
    : [];
  const isWaitingForParticipants =
    jitsiReady &&
    jitsiParticipantsLoaded &&
    jitsiLocalParticipantId !== null &&
    remoteJitsiParticipants.length === 0;

  const chatBottomRef = useRef<HTMLDivElement>(null);
  const viewModeRef = useRef(viewMode);
  const [lowData, setLowData] = useState(false);
  const lowDataRef = useRef(false);
  lowDataRef.current = lowData;
  viewModeRef.current = viewMode;

  const isMountedRef = useRef(true);
  const hasJoinedRef = useRef(false);

  const [copiedId, setCopiedId] = useState(false);
  const [sessionStartedAt, setSessionStartedAt] = useState(() => Date.now());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // ---------- Chat / attendees / hands ----------
  // These go through small server endpoints. The server applies each change
  // atomically and sets the sender's name and role itself, so users cannot
  // overwrite each other or forge messages.
  const appendChatMessage = async (text: string) => {
    try {
      const res = await postZoomChat(String(session.id), text);
      const msg = res?.message;
      if (msg) {
        setSession((prev) => ({
          ...prev,
          chatMessages: [...(prev.chatMessages || []).filter((m) => m.id !== msg.id), msg],
        }));
      }
    } catch (err) {
      console.error("Failed to send chat message:", err);
      setNotice(apiErrorMessage(err, "Could not send your message."));
    }
  };

  // Keep my raised-hand button in step with the server.
  useEffect(() => {
    const me = (session.activeAttendees || []).find(
      (a) => String(a.id) === String(currentUser.id)
    );
    if (me) setIsHandRaised(Boolean(me.isHandRaised));
  }, [session.activeAttendees, currentUser.id]);

  const removeMeFromAttendees = async () => {
    try {
      await leaveZoomClass(String(session.id));
    } catch (err) {
      console.error("Failed to leave the class:", err);
    }
  };

  const handleLeaveClass = async () => {
    hasJoinedRef.current = false; // prevents a duplicate removal on unmount
    await removeMeFromAttendees();
    try {
      jitsiApiRef.current?.executeCommand("hangup");
    } catch (e) {
      console.error(e);
    }
    onClose();
  };

  // Remove myself when the page is hidden/closed or the classroom closes by any route.
  // (Best effort: a request sent during page unload can be cancelled by the browser.
  //  The server should also expire stale attendees.)
  const leaveRef = useRef<() => void>(() => {});
  leaveRef.current = () => {
    if (!hasJoinedRef.current) return;
    hasJoinedRef.current = false;
    void removeMeFromAttendees();
  };
  useEffect(() => {
    const onHide = () => leaveRef.current();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      leaveRef.current();
    };
  }, [isOpen]);

  const handleCopyMeetingDetails = async () => {
    const text = `${session.courseCode}: ${session.title}
Instructor: ${session.instructorName}
Room: ${jaasCredentials?.room_name || "Connecting..."}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch (err) {
      console.error("Copy failed:", err);
    }
  };

  // ---------- JaaS token ----------
  useEffect(() => {
    if (!isOpen || (!isInstructor && admissionStatus !== "ADMITTED")) {
      setJaasCredentials(null);
      setIsJaasTokenLoading(false);
      setJaasTokenError(null);
      return;
    }

    let cancelled = false;

    const fetchToken = async () => {
      console.log("[JAAS DEBUG] FETCH TOKEN STARTED", session.id);
      setIsJaasTokenLoading(true);
      setJaasCredentials(null);
      setJaasTokenError(null);

      try {
       console.log("[JAAS DEBUG] CALLING JAAS TOKEN API");

const credentials = await getJaasMeetingToken(String(session.id));

console.log("[JAAS DEBUG] TOKEN RESPONSE RECEIVED", {
  hasAppId: !!credentials?.app_id,
  hasRoomName: !!credentials?.room_name,
  hasJwt: !!credentials?.jwt,
});
        if (cancelled) return;

        if (!credentials?.app_id || !credentials?.room_name || !credentials?.jwt) {
          throw new Error("The server returned incomplete JaaS credentials.");
        }
        setJaasCredentials(credentials);
      } catch (error: any) {
        if (cancelled) return;
        console.error("[JAAS] Token request failed:", error);
        setJaasTokenError(apiErrorMessage(error, "Could not connect to the classroom."));
      } finally {
        if (!cancelled) setIsJaasTokenLoading(false);
      }
    };

    void fetchToken();
    return () => {
      cancelled = true;
    };
  }, [isOpen, session.id, currentUser.id, isInstructor, admissionStatus, jaasRetryCount]);

  // ---------- Jitsi lifecycle ----------
  useEffect(() => {
    if (isOpen) {
      setJitsiOpenCount((c) => c + 1);
    } else {
      jitsiCleanupRef.current?.();
      jitsiCleanupRef.current = null;
      jitsiApiRef.current = null;
      setJitsiReady(false);
      setJitsiParticipants([]);
      setJitsiParticipantsLoaded(false);
      setIsJitsiModerator(false);
      jitsiLocalParticipantIdRef.current = null;
      setJitsiLocalParticipantId(null);
    }
  }, [isOpen]);

  // Jitsi stays mounted while PDF/whiteboard is shown, so the call never drops.
  useEffect(() => {
    const api = jitsiApiRef.current;
    if (!api || !showJitsi) return;
    try {
      api.executeCommand("setTileView", viewMode === "gallery");
    } catch (error) {
      console.error("[JITSI] Failed to change tile view:", error);
    }
  }, [viewMode, showJitsi]);

  const handleToggleLocalPreview = () => {
    const api = jitsiApiRef.current;
    if (!api) return;

    const nextVisible = !isLocalPreviewVisible;
    try {
      api.executeCommand("overwriteConfig", {
        disableSelfView: !nextVisible,
      });
      setIsLocalPreviewVisible(nextVisible);
    } catch (error) {
      console.error("[JITSI] Failed to update local self-view:", error);
    }
  };

  const handleJitsiApiReady = (api: any) => {
    console.log("[JAAS DEBUG] API READY CALLBACK FIRED", api);
    jitsiCleanupRef.current?.();

    jitsiApiRef.current = api;
    if (!isLocalPreviewVisible) {
      try {
        api.executeCommand("overwriteConfig", { disableSelfView: true });
      } catch (error) {
        console.error("[JITSI] Failed to hide local self-view:", error);
      }
    }
    try {
      if (lowDataRef.current) api.executeCommand("setVideoQuality", 180);
    } catch (error) {
      console.error("[JITSI] Failed to apply low data mode:", error);
    }
    try {
      api.executeCommand("setTileView", viewModeRef.current === "gallery");
    } catch (error) {
      console.error("[JITSI] Failed to initialize tile view:", error);
    }
    jitsiLocalParticipantIdRef.current = null;
    setJitsiLocalParticipantId(null);
    setJitsiParticipantsLoaded(false);
    setIsJitsiModerator(false);

    const refreshParticipants = async () => {
      try {
        const result = await api.getRoomsInfo();
        if (jitsiApiRef.current !== api) return;

        const participants = (result.rooms ?? []).flatMap(
          (room: any) => room.participants ?? []
        );

        setJitsiParticipants(
          participants.map((participant: any) => ({
            id: String(participant.id),
            displayName: participant.displayName || "Unknown participant",
            role: participant.role || "participant",
            avatarUrl: getParticipantAvatarUrl(participant),
            isMuted:
              typeof participant.audioMuted === "boolean"
                ? participant.audioMuted
                : null,
            isVideoMuted:
              typeof participant.videoMuted === "boolean"
                ? participant.videoMuted
                : null,
          }))
        );
        setJitsiParticipantsLoaded(true);

        const localId = jitsiLocalParticipantIdRef.current;
        if (localId) {
          const localParticipant = participants.find(
            (participant: any) => String(participant.id) === localId
          );
          setIsJitsiModerator(localParticipant?.role === "moderator");
        }
      } catch (error) {
        console.error("[JITSI] Failed to load participants:", error);
      }
    };

    const handleVideoConferenceJoined = (event: any) => {
      if (jitsiApiRef.current !== api) return;
      jitsiLocalParticipantIdRef.current = String(event.id);
      setJitsiLocalParticipantId(String(event.id));
      void refreshParticipants();
    };

    const handleVideoConferenceLeft = () => {
      if (jitsiApiRef.current !== api) return;
      jitsiLocalParticipantIdRef.current = null;
      setJitsiLocalParticipantId(null);
      setIsJitsiModerator(false);
      setJitsiParticipants([]);
      setJitsiParticipantsLoaded(false);
      setJitsiReady(false);
    };

    const handleParticipantRoleChanged = (event: any) => {
      if (jitsiApiRef.current !== api) return;
      const localId = jitsiLocalParticipantIdRef.current;
      if (!localId || String(event.id) !== localId) return;
      setIsJitsiModerator(event.role === "moderator");
    };

    const handleParticipantJoined = (event: any) => {
      if (jitsiApiRef.current !== api) return;
      const participantId = event?.id == null ? "" : String(event.id);
      if (participantId) {
        setJitsiParticipants((previous) => {
          const existing = previous.find((participant) => participant.id === participantId);
          const joinedParticipant: JitsiParticipantSummary = {
            id: participantId,
            displayName:
              event.displayName || existing?.displayName || "Unknown participant",
            role: existing?.role || "participant",
            avatarUrl: existing?.avatarUrl,
            isMuted: existing?.isMuted ?? null,
            isVideoMuted: existing?.isVideoMuted ?? null,
          };

          return existing
            ? previous.map((participant) =>
                participant.id === participantId ? joinedParticipant : participant
              )
            : [...previous, joinedParticipant];
        });
      }
      void refreshParticipants();
    };

    const handleParticipantLeft = (participant: any) => {
      if (jitsiApiRef.current !== api) return;
      setJitsiParticipants((previous) =>
        previous.filter((item) => item.id !== String(participant.id))
      );
    };

    const handleDisplayNameChange = (participant: any) => {
      if (jitsiApiRef.current !== api) return;
      setJitsiParticipants((previous) =>
        previous.map((item) =>
          item.id === String(participant.id)
            ? {
                ...item,
                displayName:
                  participant.displayname || participant.displayName || item.displayName,
              }
            : item
        )
      );
    };

    const handleParticipantMuted = (event: any) => {
      if (jitsiApiRef.current !== api) return;
      const participantId = String(event?.participantId ?? event?.id ?? "");
      const mediaType = String(event?.mediaType ?? event?.type ?? "audio").toLowerCase();
      const isMuted = event?.isMuted ?? event?.muted;

      if (
        !participantId ||
        typeof isMuted !== "boolean" ||
        (mediaType !== "audio" && mediaType !== "video")
      ) {
        void refreshParticipants();
        return;
      }

      setJitsiParticipants((previous) =>
        previous.map((participant) =>
          participant.id === participantId
            ? mediaType === "audio"
              ? { ...participant, isMuted }
              : { ...participant, isVideoMuted: isMuted }
            : participant
        )
      );
    };

    const handleAvatarChanged = (event: any) => {
      if (jitsiApiRef.current !== api) return;
      const participantId = String(event?.id ?? "");
      if (!participantId) return;

      setJitsiParticipants((previous) =>
        previous.map((participant) =>
          participant.id === participantId
            ? { ...participant, avatarUrl: getParticipantAvatarUrl(event) }
            : participant
        )
      );
    };

    const handleAudioMuteChanged = (event: any) => {
      if (jitsiApiRef.current !== api) return;
      setIsMuted(event.muted);
      const localId = jitsiLocalParticipantIdRef.current;
      if (localId && typeof event.muted === "boolean") {
        setJitsiParticipants((previous) =>
          previous.map((participant) =>
            participant.id === localId
              ? { ...participant, isMuted: event.muted }
              : participant
          )
        );
      }
    };

    const handleVideoMuteChanged = (event: any) => {
      if (jitsiApiRef.current !== api) return;
      setIsVideoOn(!event.muted);
      const participantId = String(event?.participantId ?? event?.id ?? "");
      const localId = jitsiLocalParticipantIdRef.current;
      const targetId = participantId || localId;
      if (targetId && typeof event.muted === "boolean") {
        setJitsiParticipants((previous) =>
          previous.map((participant) =>
            participant.id === targetId
              ? { ...participant, isVideoMuted: event.muted }
              : participant
          )
        );
      } else {
        void refreshParticipants();
      }
    };

    const handleScreenSharingChanged = (event: any) => {
      if (jitsiApiRef.current !== api) return;
      setIsScreenSharing(event.on);
    };
const handleCameraError = (event: any) => {
  console.error("[JAAS] Camera error:", event);
  setNotice(
    `Camera error: ${event?.message || event?.type || "Could not access camera."}`
  );
};

const handleMicError = (event: any) => {
  console.error("[JAAS] Microphone error:", event);
  setNotice(
    `Microphone error: ${event?.message || event?.type || "Could not access microphone."}`
  );
};

const handleDevicePermissionsChanged = (event: any) => {
  console.log("[JAAS] Device permissions:", event);

  const audio = event?.permissions?.audio;
  const video = event?.permissions?.video;

  if (audio?.state === "denied" || video?.state === "denied") {
    const blocked = [
      audio?.state === "denied" ? "Microphone" : "",
      video?.state === "denied" ? "Camera" : "",
    ].filter(Boolean);

    setNotice(`Device permission blocked: ${blocked.join(" and ")}`);
  }
};
const listeners: [string, (...args: any[]) => void][] = [
  ["videoConferenceJoined", handleVideoConferenceJoined],
  ["videoConferenceLeft", handleVideoConferenceLeft],
  ["participantRoleChanged", handleParticipantRoleChanged],
  ["participantJoined", handleParticipantJoined],
  ["participantLeft", handleParticipantLeft],
  ["displayNameChange", handleDisplayNameChange],
  ["participantMuted", handleParticipantMuted],
  ["avatarChanged", handleAvatarChanged],
  ["audioMuteStatusChanged", handleAudioMuteChanged],
  ["videoMuteStatusChanged", handleVideoMuteChanged],
  ["screenSharingStatusChanged", handleScreenSharingChanged],
  ["cameraError", handleCameraError],
  ["micError", handleMicError],
  ["devicePermissionsChanged", handleDevicePermissionsChanged],
];
listeners.forEach(([event, callback]) => {
  api.addListener(event, callback);
});

jitsiCleanupRef.current = () => {
  listeners.forEach(([event, callback]) => {
    api.removeListener(event, callback);
  });

  if (jitsiApiRef.current === api) {
    jitsiApiRef.current = null;
    jitsiLocalParticipantIdRef.current = null;
    setJitsiLocalParticipantId(null);
    setJitsiReady(false);
    setJitsiParticipants([]);
    setJitsiParticipantsLoaded(false);
    setIsJitsiModerator(false);
    setIsScreenSharing(false);
  }
};

setJitsiReady(true);
console.log("[JAAS DEBUG] JITSI READY SET TO TRUE");
void refreshParticipants();

    api
      .isAudioMuted()
      .then((muted: boolean) => {
        if (jitsiApiRef.current === api) setIsMuted(muted);
      })
      .catch(console.error);

    api
      .isVideoMuted()
      .then((muted: boolean) => {
        if (jitsiApiRef.current === api) setIsVideoOn(!muted);
      })
      .catch(console.error);
  };

  // Always point to the latest handler so the memoized element never goes stale.
  onApiReadyRef.current = handleJitsiApiReady;
  // Built once per session / reload / participant so UI updates and polling
  // do not disturb the live video iframe.
  const jitsiElement = useMemo(
    () => (
      <Suspense fallback={<LoadingBox text="Loading live video…" />}>
        {jaasCredentials ? (
          <JaaSMeeting
            key={`jaas-${session.id}-${jitsiOpenCount}-${currentUser.id}`}
            appId={jaasCredentials.app_id}
            roomName={jaasCredentials.room_name}
            jwt={jaasCredentials.jwt}
            onApiReady={(api: any) => onApiReadyRef.current(api)}
            configOverwrite={{
              prejoinConfig: { enabled: false },
              startWithAudioMuted: true,
              startWithVideoMuted: false,
              disableSelfView: false,
              disableModeratorIndicator: true,
              enableLobby: false,
              enableUserRolesBasedOnToken: true,
              requireDisplayName: false,
              resolution: isInstructor ? 720 : 360,
              constraints: {
                video: {
                  height: {
                    ideal: isInstructor ? 720 : 360,
                    max: isInstructor ? 720 : 480,
                  },
                },
              },
              channelLastN: 6,
              disableAudioLevels: true,
              enableNoisyMicDetection: false,
              disableDeepLinking: true,
              disableThirdPartyRequests: true,
            }}
            interfaceConfigOverwrite={{
              DISABLE_JOIN_LEAVE_NOTIFICATIONS: true,
              TILE_VIEW_MAX_COLUMNS: 4,
            }}
            userInfo={{
              displayName: currentUser.fullName,
              email: currentUser.email,
            }}
            onReadyToClose={() => {
              jitsiCleanupRef.current?.();
              jitsiCleanupRef.current = null;
              setJitsiParticipants([]);
              setJitsiParticipantsLoaded(false);
              setJitsiReady(false);
              setShowJitsi(false);
            }}
            getIFrameRef={(iframeRef) => {
              iframeRef.style.height = "100%";
              iframeRef.style.width = "100%";
              iframeRef.style.border = "none";
            }}
          />
        ) : jaasTokenError ? (
          <div className="flex flex-col items-center gap-2 px-4 text-center text-xs text-rose-300">
            <p role="alert">Could not connect to classroom: {jaasTokenError}</p>
            <button
              type="button"
              onClick={() => setJaasRetryCount((count) => count + 1)}
              className="rounded border border-slate-600 bg-slate-800 px-3 py-1.5 text-slate-100 hover:bg-slate-700"
            >
              Retry classroom connection
            </button>
          </div>
        ) : (
            <LoadingBox
              text={
                isJaasTokenLoading
                  ? "Preparing secure classroom…"
                  : "Waiting for classroom credentials…"
              }
            />
        )}
      </Suspense>
    ),
    [
      session.id,
      jitsiOpenCount,
      currentUser.id,
      currentUser.fullName,
      currentUser.email,
      isInstructor,
      jaasCredentials,
      isJaasTokenLoading,
      jaasTokenError,
    ]
  );


  useEffect(() => {
    if (isOpen) setSessionStartedAt(Date.now());
  }, [isOpen]);

  // ---------- WAITING ROOM WORKFLOW ----------

  // Reset admission state when the classroom or user changes.
  useEffect(() => {
    if (!isOpen) return;
    setAdmissionStatus("NOT_REQUESTED");
    setWaitingAdmissions([]);
    setAdmissionError(null);
    setIsAdmissionLoading(false);
  }, [isOpen, initialSession.id, currentUser.id]);

  // Student: request admission and check the current admission status.
  useEffect(() => {
    if (!isOpen || isInstructor) return;

    let cancelled = false;
console.log("[JAAS DEBUG] TOKEN EFFECT", {
  isOpen,
  sessionId: session.id,
  currentUserId: currentUser.id,
  isInstructor,
  admissionStatus,
  shouldFetch:
    isOpen && (isInstructor || admissionStatus === "ADMITTED"),
});
    const checkAdmission = async () => {
      try {
        setIsAdmissionLoading(true);
        setAdmissionError(null);

        const result = await getMyZoomAdmission(String(initialSession.id));
        if (cancelled) return;

        if (result.status === "NOT_REQUESTED") {
          const requested = await requestZoomSessionJoin(String(initialSession.id));
          if (cancelled) return;
          setAdmissionStatus(requested.status || "WAITING");
        } else {
          setAdmissionStatus(result.status);
        }
      } catch (error: any) {
        if (!cancelled) {
          console.error("[WAITING ROOM] Admission check failed:", error);
          setAdmissionError(
            apiErrorMessage(error, "Could not check classroom admission. Please try again.")
          );
        }
      } finally {
        if (!cancelled) setIsAdmissionLoading(false);
      }
    };

    void checkAdmission();
    return () => {
      cancelled = true;
    };
  }, [isOpen, isInstructor, initialSession.id, currentUser.id]);

  // Student: refresh admission status while waiting.
  useEffect(() => {
    if (!isOpen || isInstructor || admissionStatus !== "WAITING") return;

    let cancelled = false;

    const intervalId = window.setInterval(async () => {
      try {
        const result = await getMyZoomAdmission(String(initialSession.id));
        if (!cancelled && result.status !== "NOT_REQUESTED") {
          setAdmissionStatus(result.status);
        }
      } catch (error) {
        console.error("[WAITING ROOM] Status refresh failed:", error);
      }
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [isOpen, isInstructor, admissionStatus, initialSession.id]);

  // Instructor: refresh the pending admission list.
  useEffect(() => {
    const sessionId = String(initialSession.id ?? "").trim();
    if (!isOpen || !isInstructor || !sessionId) return;

    let cancelled = false;

    const loadWaitingRoom = async () => {
      try {
        const admissions = await getZoomWaitingRoom(sessionId);
        if (!cancelled) {
          setWaitingAdmissions((prev) =>
            prev.map((a) => a.id).join(",") === admissions.map((a) => a.id).join(",")
              ? prev
              : admissions
          );
          setAdmissionError(null);
        }
      } catch (error: any) {
        console.error("[WAITING ROOM] Could not load waiting students:", error);
        if (!cancelled) {
          setAdmissionError(
            apiErrorMessage(error, "Could not load the waiting room. Please check your connection.")
          );
        }
      }
    };

    void loadWaitingRoom();
    const intervalId = window.setInterval(() => void loadWaitingRoom(), 5000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [isOpen, isInstructor, initialSession.id]);

  const handleAdmitStudent = async (admissionId: number) => {
    if (processingAdmissionId !== null) return;
    try {
      setProcessingAdmissionId(admissionId);
      setAdmissionError(null);
      await admitZoomStudent(String(session.id), admissionId);
      setWaitingAdmissions((previous) => previous.filter((item) => item.id !== admissionId));
    } catch (error: any) {
      console.error("[WAITING ROOM] Admit failed:", error);
      setAdmissionError(apiErrorMessage(error, "Could not admit this student."));
    } finally {
      setProcessingAdmissionId(null);
    }
  };

  const handleRejectStudent = async (admissionId: number) => {
    if (processingAdmissionId !== null) return;
    try {
      setProcessingAdmissionId(admissionId);
      setAdmissionError(null);
      await rejectZoomStudent(String(session.id), admissionId);
      setWaitingAdmissions((previous) => previous.filter((item) => item.id !== admissionId));
    } catch (error: any) {
      console.error("[WAITING ROOM] Reject failed:", error);
      setAdmissionError(apiErrorMessage(error, "Could not reject this student."));
    } finally {
      setProcessingAdmissionId(null);
    }
  };

  // Defined above every early return so hook order can never be affected.
  const handleRetryAdmission = async () => {
    try {
      setIsAdmissionLoading(true);
      setAdmissionError(null);

      const result = await getMyZoomAdmission(String(initialSession.id));

      if (result.status === "NOT_REQUESTED" || result.status === "REJECTED") {
        const requested = await requestZoomSessionJoin(String(initialSession.id));
        setAdmissionStatus(requested.status || "WAITING");
      } else {
        setAdmissionStatus(result.status);
      }
    } catch (error: any) {
      setAdmissionError(
        apiErrorMessage(error, "Could not request classroom access. Please try again.")
      );
    } finally {
      setIsAdmissionLoading(false);
    }
  };

  // ---------- Register me as an attendee once access is granted ----------
  useEffect(() => {
    if (!isOpen || (!isInstructor && admissionStatus !== "ADMITTED")) return;

    let cancelled = false;

    setSession(initialSession);
    setPdfUrl(initialSession.presentationPdfUrl ?? null);
    setPdfName(initialSession.presentationPdfName ?? "");
    if (typeof (initialSession as any).jitsiEnabled === "boolean") {
      setShowJitsi((initialSession as any).jitsiEnabled);
    }

    (async () => {
      try {
        await attendZoomClass(String(initialSession.id));
        if (!cancelled) hasJoinedRef.current = true;
      } catch (err) {
        console.error("Failed to register attendance:", err);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialSession.id, currentUser.id, isInstructor, admissionStatus]);

  // Heartbeat: the server hides attendees who stop checking in (closed tab, crash).
  useEffect(() => {
    if (!isOpen || (!isInstructor && admissionStatus !== "ADMITTED")) return;

    const id = window.setInterval(() => {
      attendZoomClass(String(initialSession.id)).catch((err) =>
        console.error("Heartbeat failed:", err)
      );
    }, 30000);

    return () => window.clearInterval(id);
  }, [isOpen, isInstructor, admissionStatus, initialSession.id]);

  // Instructor: start the session (idempotent on the backend).
  useEffect(() => {
    if (!isOpen || !isInstructor) return;

    let cancelled = false;

    const startSession = async () => {
      try {
        const res = await CampusDatabase.startZoomSession(String(initialSession.id));
        if (cancelled) return;
        setSession((prev) => ({ ...prev, ...res }));
        onSessionUpdated?.(res);
      } catch (err: any) {
        // 400 "Only upcoming … can be started" just means it's already LIVE.
        console.info("[CLASSROOM] start returned:", err?.response?.data?.error || err?.message);
      }
    };

    void startSession();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isInstructor, initialSession.id]);

  useEffect(() => {
    if (activeDrawer === "chat") {
      chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [session.chatMessages?.length, activeDrawer]);

  // ---------- Sync shared state (PDF, chat, attendees, ended) ----------
  useEffect(() => {
    if (!isOpen || (!isInstructor && admissionStatus !== "ADMITTED")) return;

    let cancelled = false;

    const syncPresentation = async () => {
      try {
        if (document.hidden) return;
        const latest = await CampusDatabase.getZoomSession(String(initialSession.id));
        if (cancelled || !latest) return;

        // Close the room for students once the class has been ended.
        // NOTE: adjust these field names if your ZoomClassSession uses different ones.
        const ended =
          ["ENDED", "COMPLETED", "CLOSED"].includes(
            String((latest as any).status ?? "").toUpperCase()
          ) || Boolean((latest as any).endedAt);
        if (ended && !isInstructor) {
          onClose();
          return;
        }

        const nextUrl = latest.presentationPdfUrl ?? null;
        const nextName = latest.presentationPdfName ?? "";

        setPdfUrl((current) => (current === nextUrl ? current : nextUrl));
        setPdfName((current) => (current === nextName ? current : nextName));

        setSession((current) => {
          const nextChat = latest.chatMessages ?? current.chatMessages;
          const nextAtt = latest.activeAttendees ?? current.activeAttendees;
          const sameChat =
            (current.chatMessages?.length ?? 0) === (nextChat?.length ?? 0) &&
            current.chatMessages?.[current.chatMessages.length - 1]?.id ===
              nextChat?.[nextChat.length - 1]?.id;
          const same =
            current.presentationPdfUrl === nextUrl &&
            current.presentationPdfName === nextName &&
            sameChat &&
            JSON.stringify(current.activeAttendees) === JSON.stringify(nextAtt);
          if (same) return current;
          return {
            ...current,
            presentationPdfUrl: nextUrl,
            presentationPdfName: nextName,
            chatMessages: nextChat,
            activeAttendees: nextAtt,
          };
        });
      } catch (error) {
        console.error("[PDF] Presentation sync failed:", error);
      }
    };

    void syncPresentation();
    const intervalId = window.setInterval(() => void syncPresentation(), 4000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isInstructor, admissionStatus, initialSession.id]);

  // ---------- PDF ----------
  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== "application/pdf") {
      setNotice("Please select a valid PDF file.");
      e.target.value = "";
      return;
    }

    if (file.size > 20 * 1024 * 1024) {
      setNotice("PDF file is too large. Maximum allowed size is 20 MB.");
      e.target.value = "";
      return;
    }

    try {
      const updatedSession = await CampusDatabase.uploadZoomSessionPresentation(
        String(session.id),
        file
      );

setSession(updatedSession);
setPdfUrl(updatedSession.presentationPdfUrl ?? null);
setPdfName(updatedSession.presentationPdfName ?? file.name);
setShowJitsi(false);
onSessionUpdated?.(updatedSession);
setNotice("PDF uploaded successfully. It is now saved for this classroom.");
    } catch (error: any) {
      console.error("[PDF] Upload failed:", error);
      setNotice(apiErrorMessage(error, "PDF upload failed. Please try again."));
    } finally {
      if (pdfInputRef.current) pdfInputRef.current.value = "";
    }
  };

  const handleClearPdf = async () => {
    try {
      const updatedSession = await CampusDatabase.clearZoomSessionPresentation(
        String(session.id)
      );
      setSession(updatedSession);
      setPdfUrl(null);
      setPdfName("");
      onSessionUpdated?.(updatedSession);
      if (pdfInputRef.current) pdfInputRef.current.value = "";
      setNotice("Shared PDF removed successfully.");
    } catch (error: any) {
      console.error("[PDF] Clear failed:", error);
      setNotice(apiErrorMessage(error, "Could not remove the shared PDF. Please try again."));
    }
  };

  // ---------- Recording ----------
  const handleToggleRecording = async () => {
    if (!isInstructor) {
      console.warn("[SECURITY] Non-instructor attempted to record. Blocked.");
      return;
    }

    // STOP
    if (isRecording) {
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop(); // onstop finalizes everything
      } else {
        setIsRecording(false);
      }
      if (recordingTimerRef.current !== null) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      return;
    }

    // START
    try {
      setRecordingError(null);
      setRecordingBlob(null);
      setRecordingUrl(null);

      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error("Your browser does not support screen recording.");
      }

      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 15 } },
        audio: true,
      });

      recordingStreamRef.current = displayStream;

      if (!displayStream.getVideoTracks().length) {
        throw new Error("No video track was selected.");
      }

      recordedChunksRef.current = [];

      const supportedMimeTypes = [
        "video/webm;codecs=vp8,opus",
        "video/webm;codecs=vp9,opus",
        "video/webm",
      ];
      const mimeType = supportedMimeTypes.find((type) => MediaRecorder.isTypeSupported(type));

      const recorder = mimeType
        ? new MediaRecorder(displayStream, { mimeType, videoBitsPerSecond: 1_500_000 })
        : new MediaRecorder(displayStream, { videoBitsPerSecond: 1_500_000 });

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordedChunksRef.current.push(event.data);
      };

      recorder.onerror = (event) => {
        console.error("[RECORDING] Recorder error:", event);
        if (isMountedRef.current) setRecordingError("A recording error occurred.");
      };

      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || "video/webm",
        });

        // Always release the capture, even if the component is gone.
        displayStream.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;

        if (recordingTimerRef.current !== null) {
          clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }

        if (!isMountedRef.current) return;

        if (blob.size > 0) {
          setRecordingBlob(blob);
          setRecordingUrl(URL.createObjectURL(blob));
        } else {
          setRecordingError("The recording is empty.");
        }
        setIsRecording(false);
      };

      // Stop automatically if the instructor ends browser sharing.
      displayStream.getVideoTracks()[0].addEventListener(
        "ended",
        () => {
          if (recorder.state !== "inactive") recorder.stop();
        },
        { once: true }
      );

      recorder.start(1000);

      setIsRecording(true);
      setRecordingDuration(0);

      recordingTimerRef.current = window.setInterval(() => {
        setRecordingDuration((previous) => previous + 1);
      }, 1000);
    } catch (error: any) {
      console.error("[RECORDING] Failed to start:", error);

      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;

      setIsRecording(false);
      setRecordingError(error?.message || "Could not start recording.");
    }
  };

  // Warn before a refresh/close destroys an in-progress recording.
  useEffect(() => {
    if (!isRecording) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isRecording]);

  // Remove Jitsi listeners when the entire component unmounts.
  useEffect(() => {
    return () => {
      jitsiCleanupRef.current?.();
      jitsiCleanupRef.current = null;
      jitsiApiRef.current = null;
      jitsiLocalParticipantIdRef.current = null;
    };
  }, []);

  // Stop recording resources safely when the component unmounts.
  useEffect(() => {
    return () => {
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }

      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop(); // onstop releases the tracks
      } else {
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
      }
    };
  }, []);

  // Release temporary browser recording URLs when they are replaced.
  useEffect(() => {
    return () => {
      if (recordingUrl?.startsWith("blob:")) URL.revokeObjectURL(recordingUrl);
    };
  }, [recordingUrl]);

  // ---------- Reactions / chat / hands ----------
  const handleEmojiReaction = async (emoji: string) => {
    const id = Date.now();
    const left = Math.random() * 80 + 10;
    setFloatingEmojis((prev) => [...prev, { id, emoji, left }]);
    setTimeout(() => {
      setFloatingEmojis((prev) => prev.filter((e) => e.id !== id));
    }, 2500);

    await appendChatMessage(`Reacted with ${emoji}`);
  };

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    setChatInput("");
    await appendChatMessage(text);
  };

  const handleToggleHandRaise = async () => {
    const nextState = !isHandRaised;
    setIsHandRaised(nextState);
    try {
      await setZoomHand(String(session.id), nextState);
    } catch (err) {
      console.error("Failed to change hand state:", err);
      setIsHandRaised(!nextState);
      setNotice(apiErrorMessage(err, "Could not update your raised hand."));
    }
  };

  const handleLowerAllHands = async () => {
    if (!isInstructor) {
      console.warn("[SECURITY] Non-instructor attempted to lower hands. Blocked.");
      return;
    }
    try {
      await lowerZoomHands(String(session.id));
      setSession((prev) => ({
        ...prev,
        activeAttendees: (prev.activeAttendees || []).map((a) => ({ ...a, isHandRaised: false })),
      }));
    } catch (err) {
      console.error("Failed to lower hands:", err);
      setNotice(apiErrorMessage(err, "Could not lower all hands."));
    }
  };

  const handleMuteAll = async () => {
    if (!isInstructor) {
      console.warn("[SECURITY] Non-instructor attempted to mute all. Blocked.");
      return;
    }

    const api = jitsiApiRef.current;
    if (!api) {
      setNotice("The live meeting is not connected.");
      return;
    }
    if (!isJitsiModerator) {
      setNotice("You are not a Jitsi moderator. Mute All is unavailable.");
      return;
    }

    try {
      api.executeCommand("muteEveryone");
    } catch (error) {
      console.error("[JITSI] Failed to send Mute All command:", error);
      setNotice("Could not send the Mute All command.");
    }
  };

  // ---------- End class ----------
  const requestEndSession = () => {
    if (!isInstructor) {
      console.warn("[SECURITY] Non-instructor attempted to end session. Blocked.");
      return;
    }
    if (isRecording) {
      setRecordingError("Stop the recording before ending the class.");
      return;
    }
    if (isUploadingRecording) return;
    setShowEndConfirm(true);
  };

  const performEndSession = async () => {
    setShowEndConfirm(false);

    const sessionId = String(session?.id || initialSession?.id || "").trim();
    if (!sessionId) {
      setRecordingError(
        "Cannot end this classroom because its session ID is missing. Please close and reopen the classroom."
      );
      return;
    }

    let recordingUploaded = false;

    try {
      setRecordingError(null);
      setIsUploadingRecording(true);

      // 1. Upload the stopped browser recording first.
      if (recordingBlob) {
        await CampusDatabase.uploadZoomSessionRecording(
          sessionId,
          recordingBlob,
          formatClock(
            recordingDuration || Math.floor((Date.now() - sessionStartedAt) / 1000)
          )
        );
        recordingUploaded = true;
        setRecordingBlob(null); // prevents duplicate uploads on retry
      }

      // 2. End the classroom.
      const res = await CampusDatabase.endZoomSession(sessionId);

      // 3. Update local state and notify the parent.
      setSession(res);
      onSessionUpdated?.(res);

      if (recordingUrl?.startsWith("blob:")) URL.revokeObjectURL(recordingUrl);
      setRecordingUrl(null);
      setRecordingBlob(null);
      setRecordingError(null);

      try {
        jitsiApiRef.current?.executeCommand("hangup");
      } catch (e) {
        console.error(e);
      }
      onClose();
    } catch (err: any) {
      console.error("[CLASSROOM] Failed to end session:", err);
      setRecordingError(
        recordingUploaded
          ? "Recording saved. Retry End Class to close the room."
          : apiErrorMessage(err, "Could not end classroom")
      );
    } finally {
      setIsUploadingRecording(false);
    }
  };

  // ---------- Render ----------
  if (!isOpen) return null;

  // Students cannot access the classroom until admitted.
  if (!isInstructor && admissionStatus !== "ADMITTED") {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/95 backdrop-blur-xl p-4">
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-800 bg-slate-900 shadow-2xl"
        >
          <div className="border-b border-slate-800 bg-gradient-to-br from-blue-950/70 to-slate-900 px-7 py-8 text-center">
            <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-2xl border border-blue-500/30 bg-blue-500/10">
              <ShieldCheck className="h-10 w-10 text-blue-400" />
            </div>
            <h2 className="text-2xl font-bold text-white">Classroom Waiting Room</h2>
            <p className="mt-2 text-sm text-slate-400">
              {initialSession.courseCode}: {initialSession.title}
            </p>
          </div>

          <div className="px-7 py-8 text-center">
            {isAdmissionLoading ? (
              <>
                <div className="mx-auto mb-5 h-10 w-10 animate-spin rounded-full border-4 border-slate-700 border-t-blue-500" />
                <h3 className="text-lg font-semibold text-white">Checking admission...</h3>
                <p className="mt-2 text-sm text-slate-400">
                  Please wait while we check your classroom access.
                </p>
              </>
            ) : admissionStatus === "WAITING" ? (
              <>
                <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-amber-500/10">
                  <CircleDot className="h-8 w-8 animate-pulse text-amber-400" />
                </div>
                <h3 className="text-lg font-semibold text-white">
                  Waiting for instructor approval
                </h3>
                <p className="mt-3 text-sm leading-6 text-slate-400">
                  Your admission request has been sent. Your instructor must approve your
                  request before you can enter the live classroom.
                </p>
                <div className="mt-5 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-xs text-amber-300">
                  <span className="inline-block mr-2 h-2 w-2 animate-pulse rounded-full bg-amber-400" />
                  Automatically checking your admission status...
                </div>
              </>
            ) : admissionStatus === "REJECTED" ? (
              <>
                <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-red-500/10">
                  <X className="h-8 w-8 text-red-400" />
                </div>
                <h3 className="text-lg font-semibold text-white">Request not approved</h3>
                <p className="mt-3 text-sm text-slate-400">
                  Your previous admission request was declined. You can submit another request
                  if appropriate.
                </p>
              </>
            ) : (
              <>
                <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-blue-500/10">
                  <ShieldCheck className="h-8 w-8 text-blue-400" />
                </div>
                <h3 className="text-lg font-semibold text-white">Classroom access required</h3>
                <p className="mt-3 text-sm text-slate-400">
                  Request permission from your instructor to join this class.
                </p>
              </>
            )}

            {admissionError && (
              <div className="mt-5 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-left text-xs text-red-300">
                {admissionError}
              </div>
            )}

            {(admissionStatus === "REJECTED" ||
              admissionError ||
              admissionStatus === "NOT_REQUESTED") &&
              !isAdmissionLoading && (
                <button
                  type="button"
                  onClick={handleRetryAdmission}
                  className="mt-6 w-full rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-500"
                >
                  Request Classroom Access
                </button>
              )}

            <button
              type="button"
              onClick={onClose}
              className="mt-3 w-full rounded-xl border border-slate-700 px-5 py-3 text-sm font-medium text-slate-300 transition hover:bg-slate-800"
            >
              Leave Waiting Room
            </button>
          </div>

          <div className="border-t border-slate-800 px-6 py-4 text-center text-[11px] text-slate-500">
            Mekdela Amba University · Secure Classroom Access
          </div>
        </motion.div>
      </div>
    );
  }

  const newTabUrl = jaasCredentials
    ? `https://8x8.vc/${jaasCredentials.app_id}/${jaasCredentials.room_name}?jwt=${encodeURIComponent(jaasCredentials.jwt)}`
    : null;

  const iconBtnBase =
    "rounded-xl border text-xs font-medium flex flex-col items-center disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <AnimatePresence>
      <div
        key="classroom"
        className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/95"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.96 }}
          className="relative w-full max-w-7xl h-[92vh] max-h-[900px] flex flex-col bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden text-slate-100"
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between px-4 py-3 bg-slate-900 border-b border-slate-800 shrink-0">
            <div className="flex items-center space-x-3">
              <div className="flex items-center space-x-2 zoom-crimson-gradient text-red-100 border border-red-500/40 px-2.5 py-1 rounded-lg text-xs font-mono font-bold tracking-wider shadow-sm shadow-red-900/30">
                <span className="w-2 h-2 rounded-full bg-red-100 zoom-live-dot" />
                <span>LIVE CLASSROOM</span>
              </div>
              <div>
                <div className="flex items-center space-x-2">
                  <span className="font-semibold text-sm text-slate-100 truncate max-w-[280px] sm:max-w-md">
                    {session.courseCode}: {session.title}
                  </span>
                </div>
                <p className="text-xs text-slate-400 truncate max-w-[300px] sm:max-w-lg">
                  Instructor:{" "}
                  <span className="text-slate-200 font-medium">{session.instructorName}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center space-x-2">
              <div
                className="flex items-center space-x-1.5 px-3 py-1 bg-slate-800/80 border border-slate-700/60 rounded-lg text-xs font-mono text-slate-300"
                title="Time since you opened this classroom"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="font-bold">
                  <ElapsedClock startedAt={sessionStartedAt} />
                </span>
                <span className="text-[9px] text-emerald-300 font-bold bg-emerald-950/40 px-1.5 py-0.5 rounded ml-1">
                  CONNECTED
                </span>
              </div>

              <button
                type="button"
                onClick={handleCopyMeetingDetails}
                aria-label="Copy meeting details"
                className="hidden sm:flex items-center space-x-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg border border-slate-700 transition"
              >
                {copiedId ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>

              {/* Instructor only: the JWT is in the URL, so don't hand it to students. */}
              {isInstructor && newTabUrl && (
                <a
                  href={newTabUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center space-x-1.5 px-3 py-1.5 bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 text-xs font-medium rounded-lg"
                >
                  <span>Open in new tab</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}

              <button
                type="button"
                aria-label="Close classroom"
                onClick={() => {
                  if (isRecording) {
                    setRecordingError("Please stop the recording before closing the classroom.");
                    return;
                  }
                  onClose();
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                title={isRecording ? "Stop recording before closing" : "Close classroom"}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Banners */}
          {isRecording && (
            <div className="bg-red-950/80 border-b border-red-600/50 px-4 py-1.5 flex items-center justify-center space-x-2 text-xs shrink-0 z-40">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
              <span className="text-red-200 font-semibold">
                Recording in progress — {formatClock(recordingDuration)}
              </span>
              <span className="text-red-400 text-[10px]">
                (Selected tab/screen and available shared audio are being recorded)
              </span>
            </div>
          )}

          {recordingError && (
            <div className="bg-red-950/80 border-b border-red-600/50 px-4 py-2 text-center text-xs text-red-300 shrink-0">
              Recording error: {recordingError}
              <button
                type="button"
                onClick={() => setRecordingError(null)}
                className="ml-3 underline hover:text-white"
              >
                Dismiss
              </button>
            </div>
          )}

          {notice && (
            <div className="bg-blue-950/80 border-b border-blue-600/50 px-4 py-2 text-center text-xs text-blue-200 shrink-0">
              {notice}
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="ml-3 underline hover:text-white"
              >
                Dismiss
              </button>
            </div>
          )}

          {recordingUrl && !isRecording && (
            <div className="bg-emerald-950/80 border-b border-emerald-600/50 px-4 py-1.5 flex items-center justify-center space-x-3 text-xs shrink-0 z-40">
              <span className="text-emerald-200 font-semibold">
                ✅ Recording ready · {formatClock(recordingDuration)}
              </span>
              <a
                href={recordingUrl}
                download={`MAU-Lecture-${session.courseCode}-${new Date().toISOString().slice(0, 10)}.webm`}
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md font-semibold text-[11px]"
              >
                ⬇ Download
              </a>
              <button
                type="button"
                onClick={() => setRecordingUrl(null)}
                className="text-emerald-400 hover:text-emerald-200 text-[11px] underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Main Content */}
          <div className="flex-1 flex overflow-hidden relative">
            {/* Floating Emoji Layer */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden z-40">
              {floatingEmojis.map((e) => (
                <motion.div
                  key={e.id}
                  initial={{ opacity: 0, y: 50, scale: 0.5 }}
                  animate={{ opacity: [0, 1, 1, 0], y: -400, scale: [0.5, 1.2, 1.2, 1] }}
                  transition={{ duration: 2.5, ease: "easeOut" }}
                  className="absolute bottom-20 text-5xl drop-shadow-lg"
                  style={{ left: `${e.left}%` }}
                >
                  {e.emoji}
                </motion.div>
              ))}
            </div>

            <div
              className={`flex-1 flex flex-col min-w-0 ${
                viewMode === "gallery"
                  ? "bg-black p-1 sm:p-2 overflow-hidden"
                  : "bg-slate-900/50 p-2 sm:p-4 overflow-y-auto"
              }`}
            >
              {/* Speaker / Gallery View (stays mounted so the call never drops) */}
              <div
                className={`flex-1 flex flex-col min-h-0 ${
                  viewMode === "whiteboard" ? "hidden " : ""
                }${viewMode === "gallery" ? "h-full space-y-0" : "h-full space-y-3"}`}
              >
                <div
                  className={`flex-1 relative bg-slate-950 flex flex-col overflow-hidden min-h-0 ${
                    viewMode === "gallery"
                      ? "rounded-lg border border-slate-800"
                      : "rounded-xl border border-slate-800"
                  }`}
                >
                  {viewMode !== "gallery" && (
                    <div className="flex items-center justify-between px-3 py-2 bg-slate-900 border-b border-slate-800 text-xs">
                      <div className="flex items-center space-x-2">
                        <span className="w-2 h-2 rounded-full bg-emerald-400" />
                        <span className="font-semibold text-slate-200">
                          {isInstructor
                            ? "You are sharing: Slides"
                            : `${session.instructorName}'s Screen`}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-medium text-emerald-200">
                        <Users className="h-3 w-3" />
                        {remoteJitsiParticipants.length}{" "}
                        {remoteJitsiParticipants.length === 1 ? "participant" : "participants"}
                      </span>
                    </div>
                  )}

                <div className="flex-1 relative flex flex-row items-stretch gap-2 bg-slate-950 overflow-hidden min-w-0">
                  <div
                    aria-hidden={!showJitsi && !pdfUrl}
                    className={
                      showJitsi
                        ? "w-full h-full min-w-0 flex flex-col bg-black"
                        : pdfUrl
                          ? "w-[38%] min-w-[220px] max-w-[420px] h-full shrink-0 flex flex-col bg-black rounded-xl overflow-hidden border border-slate-700"
                          : "hidden"
                    }
                  >
                      {viewMode !== "gallery" && (
                        <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900/95 border-b border-slate-800 text-[11px] shrink-0">
                          <span className="text-slate-400">
                            Live Room:{" "}
                            <span className="font-mono text-slate-200">
                              MAU-Classroom-{session.id}
                            </span>
                          </span>

                          <div className="flex items-center space-x-2">
                            <button
                              type="button"
                              onClick={() => {
                                jitsiCleanupRef.current?.();
                                jitsiCleanupRef.current = null;
                                jitsiApiRef.current = null;
                                jitsiLocalParticipantIdRef.current = null;
                                setJitsiLocalParticipantId(null);
                                setJitsiReady(false);
                                setJitsiParticipants([]);
                                setJitsiParticipantsLoaded(false);
                                setIsJitsiModerator(false);
                                setIsScreenSharing(false);
                                setJitsiOpenCount((count) => count + 1);
                              }}
                              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                            >
                              Reload Video
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                const next = !lowData;
                                setLowData(next);
                                try {
                                  jitsiApiRef.current?.executeCommand(
                                    "setVideoQuality",
                                    next ? 180 : 720
                                  );
                                } catch (error) {
                                  console.error("[JITSI] Failed to change video quality:", error);
                                }
                              }}
                              className={`px-2 py-0.5 rounded border ${
                                lowData
                                  ? "bg-amber-600/20 text-amber-300 border-amber-500/40"
                                  : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
                              }`}
                              title="Use less internet and CPU by receiving low-quality video"
                            >
                              Low data: {lowData ? "ON" : "OFF"}
                            </button>

                            {isInstructor && newTabUrl && (
                              <a
                                href={newTabUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="px-2 py-0.5 rounded bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40"
                              >
                                Open in new tab
                              </a>
                            )}

                            <button
                              type="button"
                              onClick={() => setShowJitsi(false)}
                              className="px-2 py-0.5 rounded bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40"
                            >
                              Slides / PDF
                            </button>
                          </div>
                        </div>
                      )}
                      <AnimatePresence initial={false}>
                        {isWaitingForParticipants && (
                          <motion.div
                            key="waiting-for-participants"
                            initial={{ opacity: 0, y: -5 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -5 }}
                            transition={{ duration: 0.18 }}
                            role="status"
                            aria-live="polite"
                            aria-atomic="true"
                            className="z-10 flex shrink-0 items-center justify-between gap-3 border-b border-indigo-400/15 bg-gradient-to-r from-indigo-950/90 via-slate-900/95 to-slate-900/95 px-3 py-2.5 sm:px-4"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-indigo-300/15 bg-indigo-400/10 text-indigo-200">
                                <Users className="h-4 w-4" />
                              </span>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-100 sm:text-sm">
                                  Waiting for participants
                                </p>
                                <p className="truncate text-[10px] text-slate-400 sm:text-xs">
                                  Your classroom is connected. Participants will appear as they join.
                                </p>
                              </div>
                            </div>
                            <span className="shrink-0 rounded-full bg-slate-800 px-2 py-1 text-[10px] font-medium text-slate-300">
                              0 joined
                            </span>
                          </motion.div>
                        )}
                      </AnimatePresence>
                      <div className="flex-1 w-full min-h-0">{jitsiElement}</div>
                    </div>

                    {!showJitsi &&
                      (pdfUrl ? (
                       <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
                          <div className="bg-slate-900 border-b border-slate-800 px-4 py-1.5 flex items-center justify-between text-xs shrink-0">
                            <span className="text-slate-300 font-medium truncate">
                              📄 {pdfName}
                            </span>
                            {isInstructor && (
                              <button
                                type="button"
                                onClick={handleClearPdf}
                                className="text-red-400 hover:text-red-300 px-2 py-0.5 rounded bg-red-500/10"
                              >
                                Remove PDF
                              </button>
                            )}
                          </div>
                          <iframe
                            src={`${pdfUrl}#toolbar=0&navpanes=0`}
                            className="w-full flex-1 border-none bg-white"
                            title="PDF Presentation"
                          />
                        </div>
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center text-center px-6 bg-slate-950">
                          <div className="w-20 h-20 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center mb-5">
                            <FileText className="w-10 h-10 text-blue-400" />
                          </div>
                          <h2 className="text-xl font-bold text-white mb-2">
                            No presentation uploaded yet
                          </h2>
                          <p className="text-sm text-slate-400 max-w-md leading-6">
                            {isInstructor
                              ? "Upload a PDF presentation to share your lecture materials with students."
                              : "Your instructor has not shared a PDF presentation yet. Please wait."}
                          </p>
                          {isInstructor && (
                            <button
                              type="button"
                              onClick={() => pdfInputRef.current?.click()}
                              className="mt-6 flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 px-5 py-3 text-sm font-semibold text-white transition"
                            >
                              <FileText className="w-4 h-4" />
                              Upload PDF Presentation
                            </button>
                          )}
                        </div>
                      ))}
                  </div>

                </div>

                {/* Horizontal attendees */}
                {viewMode !== "gallery" && (
                  <div className="h-28 flex items-center space-x-2.5 overflow-x-auto pb-1 shrink-0">
                    {(session.activeAttendees || [])
                      .filter(
                        (a) => String(a.id) !== String(currentUser.id) && a.role === "STUDENT"
                      )
                      .map((att) => (
                        <div
                          key={att.id}
                          className="w-36 h-24 rounded-xl bg-slate-900 border border-slate-700/50 p-1 flex flex-col justify-between shrink-0 overflow-hidden"
                        >
                          <div className="flex-1 flex items-center justify-center">
                            <div className="relative">
                              <div className="w-10 h-10 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center font-bold text-xs text-slate-200">
                                {att.name.charAt(0)}
                              </div>
                              {att.isHandRaised && (
                                <span className="absolute -top-1 -right-2 text-sm">✋</span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center justify-between px-1.5 py-0.5 bg-slate-900/90 rounded text-[10px]">
                            <span className="truncate text-slate-300">{att.name}</span>
                            {att.isMuted ? (
                              <MicOff className="w-3 h-3 text-red-400 shrink-0" />
                            ) : (
                              <Mic className="w-3 h-3 text-emerald-400 shrink-0" />
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              {/* Whiteboard View */}
              {viewMode === "whiteboard" && (
                <div className="flex-1 rounded-xl overflow-hidden border border-slate-800 bg-slate-950">
                  <Suspense fallback={<LoadingBox text="Loading whiteboard…" />}>
                    <WhiteboardCanvas />
                  </Suspense>
                </div>
              )}
            </div>

            {/* Side Drawer (Chat / Participants) */}
            {activeDrawer && (
              <div className="absolute inset-0 z-30 flex min-w-0 flex-col border-l border-slate-800 bg-slate-900/95 sm:relative sm:inset-auto sm:z-auto sm:w-80 sm:shrink-0 md:w-96">
                <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
                  <span className="font-semibold text-sm text-slate-100 capitalize">
                    {activeDrawer}
                  </span>
                  <button
                    type="button"
                    aria-label="Close panel"
                    onClick={() => setActiveDrawer(null)}
                    className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {activeDrawer === "chat" ? (
                  <>
                    <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
                      {(session.chatMessages || []).map((msg) => (
                        <div
                          key={msg.id}
                          className="p-2.5 rounded-xl bg-slate-800/70 border border-slate-700/50"
                        >
                          <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                            <span className="font-semibold text-slate-200">{msg.senderName}</span>
                            <span>{msg.timestamp}</span>
                          </div>
                          <p className="text-slate-200 break-words">{msg.message}</p>
                        </div>
                      ))}
                      <div ref={chatBottomRef} />
                    </div>
                    <form
                      onSubmit={handleSendMessage}
                      className="p-3 border-t border-slate-800 flex items-center space-x-2"
                    >
                      <input
                        type="text"
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        placeholder="Type a message..."
                        aria-label="Chat message"
                        className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                      <button
                        type="submit"
                        aria-label="Send message"
                        className="p-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </form>
                  </>
                ) : (
                  <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
                    {isInstructor && (
                      <div className="flex items-center space-x-2 pb-2 border-b border-slate-800">
                        <button
                          type="button"
                          onClick={handleMuteAll}
                          className="flex-1 py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                        >
                          Mute All
                        </button>
                        <button
                          type="button"
                          onClick={handleLowerAllHands}
                          className="flex-1 py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                        >
                          Lower Hands
                        </button>
                      </div>
                    )}

                    {/* Instructor Waiting Room */}
                    {isInstructor && (
                      <div className="mb-3 pb-3 border-b border-slate-800">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                            Waiting Room
                          </span>
                          <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-400">
                            {waitingAdmissions.length} waiting
                          </span>
                        </div>

                        {admissionError && (
                          <div className="mb-2 rounded-lg border border-red-500/20 bg-red-500/10 p-2 text-[11px] text-red-300">
                            {admissionError}
                          </div>
                        )}

                        {waitingAdmissions.length === 0 ? (
                          <p className="py-3 text-center text-[11px] text-slate-500">
                            No students waiting for admission.
                          </p>
                        ) : (
                          waitingAdmissions.map((admission) => (
                            <div
                              key={admission.id}
                              className="mb-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3"
                            >
                              <div className="flex items-center gap-2">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500/10 font-bold text-amber-300">
                                  {admission.student_name.charAt(0).toUpperCase()}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate font-semibold text-slate-100">
                                    {admission.student_name}
                                  </p>
                                  <p className="truncate text-[10px] text-slate-400">
                                    @{admission.student_username}
                                  </p>
                                  <p className="text-[10px] text-slate-500">
                                    Requested:{" "}
                                    {new Date(admission.requested_at).toLocaleTimeString()}
                                  </p>
                                </div>
                              </div>

                              <div className="mt-3 flex gap-2">
                                <button
                                  type="button"
                                  disabled={processingAdmissionId !== null}
                                  onClick={() => handleAdmitStudent(admission.id)}
                                  className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-[11px] font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {processingAdmissionId === admission.id
                                    ? "Processing..."
                                    : "Admit"}
                                </button>
                                <button
                                  type="button"
                                  disabled={processingAdmissionId !== null}
                                  onClick={() => handleRejectStudent(admission.id)}
                                  className="flex-1 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] font-semibold text-red-300 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  Reject
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    {/* Live Jitsi participants */}
                    <div className="pb-2 border-b border-slate-800">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                          Live Meeting
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {jitsiParticipants.length} connected
                        </span>
                      </div>

                      {jitsiParticipants.length === 0 ? (
                        <p className="text-[11px] text-slate-500 py-2">
                          Waiting for live participants...
                        </p>
                      ) : (
                        jitsiParticipants.map((participant) => (
                          <motion.div
                            key={participant.id}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.16 }}
                            className="mb-1 flex items-center justify-between gap-2 rounded-xl border border-emerald-800/30 bg-gradient-to-r from-emerald-950/30 to-slate-900/40 p-2.5"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <ParticipantAvatar
                                displayName={participant.displayName}
                                avatarUrl={participant.avatarUrl}
                                size="small"
                              />
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-slate-100">
                                  {participant.displayName}
                                  {participant.id === jitsiLocalParticipantId ? " (You)" : ""}
                                </p>
                                {participant.role === "moderator" && (
                                  <span className="text-[10px] font-medium text-indigo-300">
                                    Host
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <span
                                title={
                                  participant.isMuted === null
                                    ? "Microphone status unavailable"
                                    : participant.isMuted
                                      ? "Microphone muted"
                                      : "Microphone on"
                                }
                                aria-label={
                                  participant.isMuted === null
                                    ? "Microphone status unavailable"
                                    : participant.isMuted
                                      ? "Microphone muted"
                                      : "Microphone on"
                                }
                              >
                                {participant.isMuted === null ? (
                                  <Mic className="h-3.5 w-3.5 text-slate-500" />
                                ) : participant.isMuted ? (
                                  <MicOff className="h-3.5 w-3.5 text-rose-400" />
                                ) : (
                                  <Mic className="h-3.5 w-3.5 text-emerald-400" />
                                )}
                              </span>
                              <span
                                title={
                                  participant.isVideoMuted === null
                                    ? "Camera status unavailable"
                                    : participant.isVideoMuted
                                      ? "Camera off"
                                      : "Camera on"
                                }
                                aria-label={
                                  participant.isVideoMuted === null
                                    ? "Camera status unavailable"
                                    : participant.isVideoMuted
                                      ? "Camera off"
                                      : "Camera on"
                                }
                              >
                                {participant.isVideoMuted === null ? (
                                  <Video className="h-3.5 w-3.5 text-slate-500" />
                                ) : participant.isVideoMuted ? (
                                  <VideoOff className="h-3.5 w-3.5 text-rose-400" />
                                ) : (
                                  <Video className="h-3.5 w-3.5 text-emerald-400" />
                                )}
                              </span>
                            </div>
                          </motion.div>
                        ))
                      )}
                    </div>

                    {/* Registered attendees */}
                    <div className="pt-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                        Registered Attendees
                      </p>

                      {(session.activeAttendees || []).map((att) => (
                        <div
                          key={att.id}
                          className="flex items-center justify-between p-2 mb-1 rounded-xl bg-slate-800/60 border border-slate-700/40"
                        >
                          <div className="flex items-center space-x-2 truncate">
                            <div className="w-7 h-7 rounded-full bg-slate-700 flex items-center justify-center font-bold text-[11px] shrink-0">
                              {att.name.charAt(0)}
                            </div>
                            <span className="truncate text-slate-200 font-medium">{att.name}</span>
                            {att.isHandRaised && <span>✋</span>}
                          </div>
                          {att.isMuted ? (
                            <MicOff className="w-3.5 h-3.5 text-red-400 shrink-0" />
                          ) : (
                            <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom Control Bar */}
          <div className="px-3 sm:px-5 py-2.5 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center space-x-1.5">
              {(
                [
                  { mode: "speaker", title: "Speaker / Presentation View", Icon: Presentation },
                  { mode: "gallery", title: "Gallery View", Icon: LayoutGrid },
                  { mode: "whiteboard", title: "Whiteboard", Icon: PenTool },
                ] as const
              ).map(({ mode, title, Icon }) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setViewMode(mode)}
                  aria-label={title}
                  title={title}
                  className={`p-2 rounded-xl border text-xs flex items-center space-x-1 ${
                    viewMode === mode
                      ? "bg-blue-600/25 border-blue-500/50 text-blue-300"
                      : "bg-slate-800/70 border-slate-700 text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </button>
              ))}
            </div>

            <div className="flex items-center flex-wrap gap-1.5 sm:gap-2">
              <button
                type="button"
                disabled={!jitsiReady}
                aria-label="Toggle microphone"
                onClick={() => jitsiApiRef.current?.executeCommand("toggleAudio")}
                className={`px-3 py-2 min-w-[56px] ${iconBtnBase} ${
                  isMuted
                    ? "bg-red-950/60 border-red-500/40 text-red-300"
                    : "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800"
                }`}
              >
                {isMuted ? (
                  <MicOff className="w-4 h-4 mb-0.5" />
                ) : (
                  <Mic className="w-4 h-4 mb-0.5" />
                )}
                <span className="text-[10px]">{isMuted ? "Unmute" : "Mute"}</span>
              </button>

              <button
                type="button"
                disabled={!jitsiReady}
                aria-label="Toggle camera"
                onClick={() => jitsiApiRef.current?.executeCommand("toggleVideo")}
                className={`px-3 py-2 min-w-[56px] ${iconBtnBase} ${
                  !isVideoOn
                    ? "bg-red-950/60 border-red-500/40 text-red-300"
                    : "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800"
                }`}
              >
                {isVideoOn ? (
                  <Video className="w-4 h-4 mb-0.5" />
                ) : (
                  <VideoOff className="w-4 h-4 mb-0.5" />
                )}
                <span className="text-[10px]">{isVideoOn ? "Stop" : "Camera"}</span>
              </button>

              <button
                type="button"
                disabled={!jitsiReady}
                aria-label="Toggle screen sharing"
                onClick={() => jitsiApiRef.current?.executeCommand("toggleShareScreen")}
                className={`px-3 py-2 min-w-[64px] ${iconBtnBase} ${
                  isScreenSharing
                    ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300"
                    : "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800"
                }`}
              >
                <MonitorUp className="w-4 h-4 mb-0.5" />
                <span className="text-[10px]">Sharing</span>
              </button>

              {!isInstructor && pdfUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setShowJitsi(false);
                    setViewMode("speaker");
                  }}
                  className={`px-3 py-2 min-w-[54px] bg-blue-600/20 hover:bg-blue-600/30 border-blue-500/40 text-blue-300 ${iconBtnBase}`}
                >
                  <FileText className="w-4 h-4 mb-0.5" />
                  <span className="text-[10px]">View PDF</span>
                </button>
              )}

              {isInstructor && (
                <>
                  <input
                    ref={pdfInputRef}
                    type="file"
                    accept="application/pdf"
                    onChange={handlePdfUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => pdfInputRef.current?.click()}
                    className={`px-3 py-2 min-w-[54px] bg-slate-800/80 hover:bg-slate-800 border-slate-700 text-slate-200 ${iconBtnBase}`}
                  >
                    <FileText className="w-4 h-4 mb-0.5" />
                    <span className="text-[10px]">PDF</span>
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={!jitsiReady}
                aria-label={isLocalPreviewVisible ? "Hide local self-view" : "Show local self-view"}
                aria-pressed={isLocalPreviewVisible}
                onClick={handleToggleLocalPreview}
                title={
                  isLocalPreviewVisible
                    ? "Hide your self-view without turning off your camera"
                    : "Show your self-view"
                }
                className={`px-3 py-2 min-w-[54px] ${iconBtnBase} ${
                  isLocalPreviewVisible
                    ? "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800"
                    : "bg-indigo-950/60 border-indigo-500/40 text-indigo-300"
                }`}
              >
                {isLocalPreviewVisible ? (
                  <Eye className="w-4 h-4 mb-0.5" />
                ) : (
                  <EyeOff className="w-4 h-4 mb-0.5" />
                )}
                <span className="text-[10px]">Self view</span>
              </button>

              <button
                type="button"
                onClick={() => setShowJitsi((v) => !v)}
                className={`px-3 py-2 min-w-[54px] ${iconBtnBase} ${
                  showJitsi
                    ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300"
                    : "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800"
                }`}
              >
                <Video className="w-4 h-4 mb-0.5" />
                <span className="text-[10px]">Live</span>
              </button>

              <div className="hidden md:flex items-center space-x-1 px-2 py-1.5 rounded-xl bg-slate-900/90 border border-slate-800">
                {["👍", "❤️", "😂", "🎉", "👏"].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    aria-label={`React with ${emoji}`}
                    onClick={() => handleEmojiReaction(emoji)}
                    className="hover:scale-125 transition-transform text-sm px-1"
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleToggleHandRaise}
                aria-label="Raise hand"
                aria-pressed={isHandRaised}
                className={`px-2.5 py-2 ${iconBtnBase} ${
                  isHandRaised
                    ? "bg-amber-950/60 border-amber-500/40 text-amber-300"
                    : "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800"
                }`}
                title="Raise Hand"
              >
                <Hand className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setActiveDrawer((d) => (d === "participants" ? null : "participants"))}
                className={`relative px-3 py-2 min-w-[60px] ${iconBtnBase} ${
                  activeDrawer === "participants"
                    ? "bg-blue-600/25 border-blue-500/50 text-blue-300"
                    : "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800"
                }`}
              >
                <Users className="w-4 h-4 mb-0.5" />
                <span className="text-[10px]">People</span>
                <span className="absolute -top-1.5 -right-1 px-1.5 py-0.5 rounded-full bg-blue-600 text-[10px] font-bold text-white">
                  {Math.max((session.activeAttendees || []).length, jitsiParticipants.length)}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveDrawer((d) => (d === "chat" ? null : "chat"))}
                className={`relative px-3 py-2 min-w-[54px] ${iconBtnBase} ${
                  activeDrawer === "chat"
                    ? "bg-blue-600/25 border-blue-500/50 text-blue-300"
                    : "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800"
                }`}
              >
                <MessageSquare className="w-4 h-4 mb-0.5" />
                <span className="text-[10px]">Chat</span>
                {(session.chatMessages?.length || 0) > 0 && (
                  <span className="absolute -top-1.5 -right-1 px-1.5 py-0.5 rounded-full bg-blue-600 text-[10px] font-bold text-white">
                    {session.chatMessages?.length}
                  </span>
                )}
              </button>

              {isInstructor && (
                <button
                  type="button"
                  onClick={handleToggleRecording}
                  disabled={isUploadingRecording}
                  aria-label={isRecording ? "Stop recording" : "Start recording"}
                  className={`px-3 py-2 min-w-[54px] ${iconBtnBase} ${
                    isUploadingRecording
                      ? "bg-slate-800 border-slate-700 text-slate-500"
                      : isRecording
                        ? "bg-red-600 border-red-500 text-white"
                        : "bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800"
                  }`}
                >
                  <CircleDot className="w-4 h-4 mb-0.5" />
                  <span className="text-[10px]">{isRecording ? "Stop" : "REC"}</span>
                </button>
              )}
            </div>

            <div>
              {isInstructor ? (
                <button
                  type="button"
                  onClick={requestEndSession}
                  disabled={isUploadingRecording}
                  className={`px-3.5 py-2 rounded-xl text-white text-xs font-semibold flex items-center space-x-1.5 shadow-sm ${
                    isUploadingRecording
                      ? "bg-slate-700 cursor-not-allowed opacity-70"
                      : "bg-red-600 hover:bg-red-500"
                  }`}
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>{isUploadingRecording ? "Saving..." : "End Class"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleLeaveClass}
                  className="px-3.5 py-2 rounded-xl bg-red-600/90 hover:bg-red-500 text-white text-xs font-semibold flex items-center space-x-1.5"
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>Leave</span>
                </button>
              )}
            </div>
          </div>

          {/* End-class confirmation (replaces confirm()) */}
          {showEndConfirm && (
            <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
              <div
                role="dialog"
                aria-modal="true"
                aria-label="End classroom"
                className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-6 text-center shadow-2xl"
              >
                <h3 className="text-lg font-semibold text-white">End this classroom?</h3>
                <p className="mt-2 text-sm text-slate-400">
                  The class will end for everyone.
                  {recordingBlob ? " Your recording will be uploaded first." : ""}
                </p>
                <div className="mt-6 flex gap-3">
                  <button
                    type="button"
                    onClick={() => setShowEndConfirm(false)}
                    className="flex-1 rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-300 hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={performEndSession}
                    className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-500"
                  >
                    End Class
                  </button>
                </div>
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
}