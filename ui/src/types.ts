// The data contract from state.go, and Model and Placement from llamalog.go.
// The simulation in demo.ts sends exactly the same shape.

/** null means "no sensor". */
export type Reading = number | null;

export interface State {
  time: number;
  version: string;
  /** Left out when everything is fine. */
  error?: "no-nvidia-smi" | "nvidia-smi-failed";
  host: Host;
  gpus: GPU[];
  model: Model | null;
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
