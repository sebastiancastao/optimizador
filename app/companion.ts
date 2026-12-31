"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { emotionText, levelsFromReading, sameReader } from "./emotions";
import { CameraError, readFace } from "./camera";
import { type Checkin, newCheckin } from "./checkins";
import { dayKey, fromLocalTime, type Task } from "./tasks";
import { calibrate, energyWords, moodWords, nudgesFor } from "./wellbeing";

// The hourly camera reading and the notifications. Both are chosen per device and only work while Pulso is open.

const PREFS_KEY = "pulso.companion.v1";
const SENT_KEY = "pulso.nudges.v1";
const SLOT_KEY = "pulso.camera.slot.v1";
const minute = 60_000;
const hour = 60 * minute;

/** from, to: the hours of the day in which Pulso may read or notify, [from, to). */
export type CompanionPrefs = { camera: boolean; notifications: boolean; from: number; to: number };
const defaults: CompanionPrefs = { camera: false, notifications: false, from: 8, to: 20 };

function readJson(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Without storage the choice lasts until the tab closes.
  }
}

function readPrefs(): CompanionPrefs {
  const saved = readJson(PREFS_KEY) as Partial<CompanionPrefs> | null;
  const valid = saved && Number.isInteger(saved.from) && Number.isInteger(saved.to) && saved.from! >= 0 && saved.to! <= 24 && saved.from! < saved.to!;
  return {
    camera: saved?.camera === true, notifications: saved?.notifications === true,
    from: valid ? saved.from! : defaults.from, to: valid ? saved.to! : defaults.to,
  };
}

const canNotify = () => typeof Notification !== "undefined" && Notification.permission === "granted";

/** Each notification goes out once, even with Pulso open in several tabs. */
function firstTime(id: string) {
  const sent = readJson(SENT_KEY);
  const list = Array.isArray(sent) ? sent as string[] : [];
  if (list.includes(id)) return false;
  writeJson(SENT_KEY, [...list, id].slice(-200));
  return true;
}

function notify(id: string, title: string, body: string) {
  if (!canNotify() || !firstTime(id)) return;
  try {
    const notification = new Notification(title, { body, tag: id, icon: "/pulso.png" });
    notification.onclick = () => {
      window.focus();
      window.location.hash = "bienestar";
      notification.close();
    };
  } catch {
    // Some mobile browsers only allow notifications from a service worker.
  }
}

export type CameraState = { status: "idle" | "reading" | "error"; message: string };
export type Companion = {
  prefs: CompanionPrefs; camera: CameraState; notificationsBlocked: boolean;
  setCamera: (on: boolean) => void; setNotifications: (on: boolean) => void; setHours: (from: number, to: number) => void;
  readNow: () => void;
};

export function useCompanion(tasks: Task[], checkins: Checkin[], now: number, save: (checkin: Checkin) => void): Companion {
  const [prefs, setPrefs] = useState(defaults);
  const [ready, setReady] = useState(false);
  const [camera, setCameraState] = useState<CameraState>({ status: "idle", message: "" });
  const [notificationsBlocked, setBlocked] = useState(false);
  const reading = useRef(false);
  const latest = useRef({ checkins, save, prefs });
  latest.current = { checkins, save, prefs };

  useEffect(() => {
    setPrefs(readPrefs());
    setBlocked(typeof Notification !== "undefined" && Notification.permission === "denied");
    setReady(true);
  }, []);

  const change = useCallback((next: Partial<CompanionPrefs>) => {
    const merged = { ...latest.current.prefs, ...next };
    latest.current.prefs = merged;
    writeJson(PREFS_KEY, merged);
    setPrefs(merged);
  }, []);

  const read = useCallback(async (scheduled: boolean) => {
    if (reading.current) return;
    reading.current = true;
    setCameraState({ status: "reading", message: "" });
    try {
      const { face, emotion } = await readFace();
      const raw = levelsFromReading(face, emotion);
      // Turned off while the model was loading: respect it.
      if (scheduled && !latest.current.prefs.camera) return setCameraState({ status: "idle", message: "" });
      const levels = calibrate(raw, sameReader(latest.current.checkins, emotion));
      const checkin = newCheckin("camera", { ...levels, raw, ...(emotion ? { emotion } : {}) }, Date.now());
      latest.current.save(checkin);
      setCameraState({ status: "idle", message: "" });
      if (scheduled && latest.current.prefs.notifications) {
        notify("camera:" + checkin.id, "¿Te sientes así?", (emotion ? "Expresión: " + emotionText(emotion).toLocaleLowerCase("es") + ". " : "") + "Ánimo: " + moodWords[Math.round(levels.mood) - 1].toLocaleLowerCase("es") +
          " · Energía: " + energyWords[Math.round(levels.energy) - 1].toLocaleLowerCase("es") + ". Es una estimación: confírmala o corrígela.");
      }
    } catch (error) {
      setCameraState({ status: "error", message: error instanceof CameraError ? error.message : "No se pudo leer la cámara." });
    } finally {
      reading.current = false;
    }
  }, []);

  // One look per minute: enough for hourly readings and for notifications.
  const clock = Math.floor(now / minute);
  useEffect(() => {
    if (!ready) return;
    const at = Date.now();
    const currentHour = Math.floor((at - fromLocalTime(dayKey(at))) / hour);
    if (prefs.camera && currentHour >= prefs.from && currentHour < prefs.to) {
      const last = Number(readJson(SLOT_KEY)) || 0;
      if (at - last >= hour) {
        // Taken before reading, so another tab does not turn the camera on too.
        writeJson(SLOT_KEY, at);
        void read(true);
      }
    }
    if (prefs.notifications) for (const nudge of nudgesFor(tasks, checkins, at, prefs)) notify(nudge.id, nudge.title, nudge.body);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, clock, prefs, read]);

  return {
    prefs, camera, notificationsBlocked,
    setCamera: (on) => change({ camera: on }),
    setHours: (from, to) => change({ from, to }),
    setNotifications: (on) => {
      if (!on || typeof Notification === "undefined") return change({ notifications: false });
      void Notification.requestPermission().then((permission) => {
        setBlocked(permission === "denied");
        change({ notifications: permission === "granted" });
      });
    },
    readNow: () => {
      writeJson(SLOT_KEY, Date.now());
      void read(false);
    },
  };
}
