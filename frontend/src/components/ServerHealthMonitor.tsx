import {
  AlertCircle,
  LoaderCircle,
  Moon,
  PhoneCall,
  Radio,
} from "lucide-react";
import type { ServerHealthState } from "../services/chatApi";

interface ServerHealthMonitorProps {
  status: ServerHealthState;
  wakeAttempted: boolean;
  isWakeSubmitting?: boolean;
  statusDetail?: string;
  onWakeUp: () => void;
}

export default function ServerHealthMonitor({
  status,
  wakeAttempted,
  isWakeSubmitting = false,
  statusDetail,
  onWakeUp,
}: ServerHealthMonitorProps) {
  const showWakeButton = status === "sleeping" || status === "error";

  const labelMap: Record<ServerHealthState, string> = {
    checking: "Checking Server...",
    online: "Server Online",
    sleeping: "Server Sleeping",
    waking: "Waking Up...",
    error: "Server Error",
  };

  const titleMap: Record<ServerHealthState, string> = {
    checking: "Checking backend server availability...",
    online: "Backend server is online and ready",
    sleeping:
      statusDetail ||
      "Backend server is sleeping or unavailable. Use Wake Up Server to start it.",
    waking:
      statusDetail ||
      "Wake-up request sent. Checking server availability every 20 seconds...",
    error:
      statusDetail || "Backend server could not be reached. Please try again later.",
  };

  return (
    <div className="server-health-monitor">
      <div
        className={`server-health-pill ${status}`}
        role="status"
        aria-live="polite"
        title={titleMap[status]}
      >
        {status === "checking" && (
          <LoaderCircle size={13} className="spin" aria-hidden="true" />
        )}
        {status === "online" && (
          <span className="health-dot online" aria-hidden="true" />
        )}
        {status === "sleeping" && (
          <Moon size={13} className="health-icon" aria-hidden="true" />
        )}
        {status === "waking" && (
          <Radio size={13} className="health-pulse-icon" aria-hidden="true" />
        )}
        {status === "error" && (
          <AlertCircle size={13} className="health-icon" aria-hidden="true" />
        )}
        <span className="server-health-label">{labelMap[status]}</span>
      </div>

      {showWakeButton && (
        <button
          type="button"
          className="wake-server-btn"
          onClick={onWakeUp}
          disabled={wakeAttempted || isWakeSubmitting}
          title={
            wakeAttempted
              ? "Wake-up already used for this session"
              : "Send a one-time wake-up signal to start the backend server"
          }
          aria-label={
            wakeAttempted
              ? "Wake-up already attempted for this session"
              : "Wake Up Server"
          }
        >
          {isWakeSubmitting ? (
            <>
              <LoaderCircle size={13} className="spin" aria-hidden="true" />
              <span>Waking...</span>
            </>
          ) : wakeAttempted ? (
            <>
              <PhoneCall size={13} aria-hidden="true" />
              <span>Wake-Up Used</span>
            </>
          ) : (
            <>
              <PhoneCall size={13} aria-hidden="true" />
              <span>Wake Up Server</span>
            </>
          )}
        </button>
      )}
    </div>
  );
}
