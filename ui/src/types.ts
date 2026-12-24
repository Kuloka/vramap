// The data contract from state.go, and Model and Placement from llamalog.go.
// The simulation in demo.ts sends exactly the same shape.

/** null means "no sensor". */
import type { Trouble } from "./why.ts";

export type Reading = number | null;

export interface State {
  time: number;
  version: string;
  /** "" is this computer, otherwise the SSH address. */
  machine: string;
  /** Left out when everything is fine. */
  error?: "no-nvidia-smi" | "nvidia-smi-failed" | "connecting" | "ssh-failed";
  /** What ssh said. */
  detail?: string;
  /** The readings are old, from this time. Left out when they are live. */
  seen?: number;
  host: Host;
  gpus: GPU[];
  model: Model | null;
  /** Answers that other programs are getting now, left out when there are none. */
  asked?: number;
  /** The last trouble that was written down, see history.go. */
  event?: Trouble;
  /** A model that vramap has taken out of memory: nobody asked ("idle"), or this program needs the cards. */
  asleep?: { name: string; why: string };
  /** More machines on the same board. IDs of their cards start with the address. */
  beside?: State[];
}

export interface Host {
  cpu: string;
  cpuUtil: Reading;
  cpuTemp: Reading;
  /** MiB */
  ramUsed: Reading;
  /** MiB */
  ramTotal: Reading;
}

export interface GPU {
  id: string;
  index: number;
  name: string;
  temp: Reading;
  /** percent */
  fan: Reading;
  util: Reading;
  /** MiB */
  memUsed: Reading;
  /** MiB */
  memTotal: Reading;
  power: Reading;
  powerLimit: Reading;
  clock: Reading;
  clockMax: Reading;
  gen: Reading;
  genMax: Reading;
  width: Reading;
  widthMax: Reading;
  /** slowed down by heat */
  throttle: boolean;
  /** was here, does not answer now */
  lost: boolean;
}

export interface Model {
  /** Ollama reports weights and cache as one number, it is in weights then. */
  source: "log" | "ollama";
  name: string;
  layersOnGpu: number;
  layersTotal: number;
  devices: Placement[];
}

export interface Placement {
  /** CUDA0 */
  device: string;
  /** as printed in the log, may be empty */
  gpuName: string;
  /** matched card index, -1 if not matched */
  gpu: number;
  /** "0-39", empty if the log does not list layers */
  layers: string;
  /** MiB */
  weights: number;
  /** MiB */
  kv: number;
}
