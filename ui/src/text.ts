// Every text on the page, in all languages. TypeScript refuses a build when one of them misses a text.
import type { GPU } from "./types";

const en = {
    log: "Open llama.cpp log", language: "Language", fit: "Fit", cards: (n: number) => n + (n === 1 ? " card" : " cards"),
  ok: "Working", hot: "Fan failed", lost: "Card lost", narrow: "Bad riser", idle: "Idle", server: "Processor", ram: "Memory", model: "Model",
  load: "load", W: "W", GB: "GB", layers: "layers", noConn: "no connection", close: "Close",
  waiting: "Reading the hardware", noSmi: "nvidia-smi was not found. Install the NVIDIA driver.", smiBad: "nvidia-smi does not answer. Check the driver.", offline: "gpuboard has stopped, the numbers are old", allOk: "Everything works", sim: "Simulation. ",
  pHot: (g: GPU) => `GPU ${g.index} is at ${g.temp} °C and has slowed down`, pWarm: (g: GPU) => `GPU ${g.index} is hot, ${g.temp} °C`, pLost: (g: GPU) => `GPU ${g.index} does not answer, check its power and riser`, pNarrow: (g: GPU) => `GPU ${g.index} uses ${g.width} of ${g.widthMax} PCIe lanes, check the riser`, pMem: (g: GPU) => `GPU ${g.index} is almost out of memory`,
  of: "of", temp: "Temperature", util: "Load", fan: "Fan", stopped: "stopped", noSensor: "no sensor", power: "Power", clock: "Clock", mem: "Memory", pcie: "PCIe", gen: "gen", weights: "Weights", kv: "Cache", lay: "Layers", onGpu: "On cards",
  fanNote: "This card has no fan sensor, so the fan on the board follows its load.", lineNote: "The light on the line follows the card load. It is not measured traffic.", tempLast: "Temperature, last two minutes",
  noLog: "open its log", logHelp: "Start llama-server with -v, save its output and open that file here.", logOk: "Log loaded", logBad: "This log does not say where the model went, start llama-server with -v", logDemo: "The simulation does not read logs",
};

export type Text = typeof en;
export type Lang = "en" | "zh" | "ru";

const ru: Text = {
    log: "Открыть лог llama.cpp", language: "Язык", fit: "Вписать", cards: (n: number) => n + " " + (n === 1 ? "карта" : n < 5 ? "карты" : "карт"),
  ok: "Работает", hot: "Встал вентилятор", lost: "Карта отвалилась", narrow: "Плохой райзер", idle: "Простой", server: "Процессор", ram: "Память", model: "Модель",
  load: "загрузка", W: "Вт", GB: "ГБ", layers: "слои", noConn: "нет связи", close: "Закрыть",
  waiting: "Опрашиваю железо", noSmi: "nvidia-smi не найден, поставь драйвер NVIDIA", smiBad: "nvidia-smi не отвечает, проверь драйвер", offline: "gpuboard остановлен, цифры старые", allOk: "Всё работает", sim: "Симуляция. ",
  pHot: (g: GPU) => `GPU ${g.index} нагрелась до ${g.temp} °C и сбросила частоту`, pWarm: (g: GPU) => `GPU ${g.index} горячая, ${g.temp} °C`, pLost: (g: GPU) => `GPU ${g.index} не отвечает, проверь питание и райзер`, pNarrow: (g: GPU) => `GPU ${g.index} работает на ${g.width} из ${g.widthMax} линий PCIe, проверь райзер`, pMem: (g: GPU) => `У GPU ${g.index} почти кончилась память`,
  of: "из", temp: "Температура", util: "Загрузка", fan: "Вентилятор", stopped: "стоит", noSensor: "нет датчика", power: "Питание", clock: "Частота", mem: "Память", pcie: "PCIe", gen: "поколение", weights: "Веса", kv: "Кэш", lay: "Слои", onGpu: "На картах",
  fanNote: "У карты нет датчика вентилятора, поэтому на борде он крутится по загрузке.", lineNote: "Свет на линии идёт по загрузке карты, это не измеренный трафик.", tempLast: "Температура за две минуты",
  noLog: "открой её лог", logHelp: "Запусти llama-server с ключом -v, сохрани вывод и открой этот файл здесь.", logOk: "Лог загружен", logBad: "В логе не видно, куда легла модель, запусти llama-server с ключом -v", logDemo: "Симуляция логи не читает",
};

const zh: Text = {
  log: "打开 llama.cpp 日志", language: "语言", fit: "适应窗口", cards: (n: number) => n + " 张显卡",
  ok: "正常", hot: "风扇故障", lost: "显卡掉线", narrow: "转接线不良", idle: "空闲", server: "处理器", ram: "内存", model: "模型",
  load: "负载", W: "W", GB: "GB", layers: "层", noConn: "无连接", close: "关闭",
  waiting: "正在读取硬件信息", noSmi: "未找到 nvidia-smi，请安装 NVIDIA 驱动。", smiBad: "nvidia-smi 没有响应，请检查驱动。", offline: "gpuboard 已停止，显示的是旧数据", allOk: "一切正常", sim: "模拟：",
  pHot: (g: GPU) => `GPU ${g.index} 温度 ${g.temp} °C，已降频`, pWarm: (g: GPU) => `GPU ${g.index} 温度偏高，${g.temp} °C`, pLost: (g: GPU) => `GPU ${g.index} 没有响应，请检查供电和转接线`, pNarrow: (g: GPU) => `GPU ${g.index} 只用了 ${g.widthMax} 条 PCIe 通道中的 ${g.width} 条，请检查转接线`, pMem: (g: GPU) => `GPU ${g.index} 显存即将用尽`,
  of: "/", temp: "温度", util: "负载", fan: "风扇", stopped: "停转", noSensor: "无传感器", power: "功耗", clock: "频率", mem: "显存", pcie: "PCIe", gen: "Gen", weights: "权重", kv: "缓存", lay: "层", onGpu: "显卡上的层",
  fanNote: "这张卡没有风扇传感器，画面中的风扇按负载转动。", lineNote: "线上的光点随显卡负载变化，并非实测流量。", tempLast: "最近两分钟的温度",
  noLog: "打开它的日志", logHelp: "用 -v 启动 llama-server，保存输出，然后在这里打开该文件。", logOk: "日志已加载", logBad: "日志中没有模型分布信息，请用 -v 启动 llama-server", logDemo: "模拟模式不读取日志",
};

export const TEXT: Record<Lang, Text> = { en, zh, ru };

/** The language switch, in this order. "code" goes into the lang attribute, so browsers pick Chinese and not Japanese glyphs. */
export const LANGS: { id: Lang; name: string; code: string }[] = [
  { id: "en", name: "English", code: "en" }, { id: "zh", name: "中文", code: "zh-CN" }, { id: "ru", name: "Русский", code: "ru" },
];
