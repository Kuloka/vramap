// Every text on the page, in both languages. TypeScript refuses a build when "ru" misses one.
import type { GPU } from "./types";

const en = {
    log: "Open llama.cpp log", other: "Русский", fit: "Fit", cards: (n: number) => n + (n === 1 ? " card" : " cards"),
  ok: "Working", hot: "Fan failed", lost: "Card lost", narrow: "Bad riser", idle: "Idle", server: "Processor", ram: "Memory", model: "Model",
  load: "load", W: "W", GB: "GB", layers: "layers", noConn: "no connection", close: "Close",
  waiting: "Reading the hardware", noSmi: "nvidia-smi was not found. Install the NVIDIA driver.", smiBad: "nvidia-smi does not answer. Check the driver.", offline: "gpuboard has stopped, the numbers are old", allOk: "Everything works", sim: "Simulation. ",
  pHot: (g: GPU) => `GPU ${g.index} is at ${g.temp} °C and has slowed down`, pWarm: (g: GPU) => `GPU ${g.index} is hot, ${g.temp} °C`, pLost: (g: GPU) => `GPU ${g.index} does not answer, check its power and riser`, pNarrow: (g: GPU) => `GPU ${g.index} uses ${g.width} of ${g.widthMax} PCIe lanes, check the riser`, pMem: (g: GPU) => `GPU ${g.index} is almost out of memory`,
  of: "of", temp: "Temperature", util: "Load", fan: "Fan", stopped: "stopped", noSensor: "no sensor", power: "Power", clock: "Clock", mem: "Memory", pcie: "PCIe", gen: "gen", weights: "Weights", kv: "Cache", lay: "Layers", onGpu: "On cards",
  fanNote: "This card has no fan sensor, so the fan on the board follows its load.", lineNote: "The light on the line follows the card load. It is not measured traffic.", tempLast: "Temperature, last two minutes",
  noLog: "open its log", logHelp: "Start llama-server with -v, save its output and open that file here.", logOk: "Log loaded", logBad: "This log does not say where the model went, start llama-server with -v", logDemo: "The simulation does not read logs",
};

export type Text = typeof en;
export type Lang = "en" | "ru";

const ru: Text = {
    log: "Открыть лог llama.cpp", other: "English", fit: "Вписать", cards: (n: number) => n + " " + (n === 1 ? "карта" : n < 5 ? "карты" : "карт"),
  ok: "Работает", hot: "Встал вентилятор", lost: "Карта отвалилась", narrow: "Плохой райзер", idle: "Простой", server: "Процессор", ram: "Память", model: "Модель",
  load: "загрузка", W: "Вт", GB: "ГБ", layers: "слои", noConn: "нет связи", close: "Закрыть",
  waiting: "Опрашиваю железо", noSmi: "nvidia-smi не найден, поставь драйвер NVIDIA", smiBad: "nvidia-smi не отвечает, проверь драйвер", offline: "gpuboard остановлен, цифры старые", allOk: "Всё работает", sim: "Симуляция. ",
  pHot: (g: GPU) => `GPU ${g.index} нагрелась до ${g.temp} °C и сбросила частоту`, pWarm: (g: GPU) => `GPU ${g.index} горячая, ${g.temp} °C`, pLost: (g: GPU) => `GPU ${g.index} не отвечает, проверь питание и райзер`, pNarrow: (g: GPU) => `GPU ${g.index} работает на ${g.width} из ${g.widthMax} линий PCIe, проверь райзер`, pMem: (g: GPU) => `У GPU ${g.index} почти кончилась память`,
  of: "из", temp: "Температура", util: "Загрузка", fan: "Вентилятор", stopped: "стоит", noSensor: "нет датчика", power: "Питание", clock: "Частота", mem: "Память", pcie: "PCIe", gen: "поколение", weights: "Веса", kv: "Кэш", lay: "Слои", onGpu: "На картах",
  fanNote: "У карты нет датчика вентилятора, поэтому на борде он крутится по загрузке.", lineNote: "Свет на линии идёт по загрузке карты, это не измеренный трафик.", tempLast: "Температура за две минуты",
  noLog: "открой её лог", logHelp: "Запусти llama-server с ключом -v, сохрани вывод и открой этот файл здесь.", logOk: "Лог загружен", logBad: "В логе не видно, куда легла модель, запусти llama-server с ключом -v", logDemo: "Симуляция логи не читает",
};

export const TEXT: Record<Lang, Text> = { en, ru };
