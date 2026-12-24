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
  models: "Models", connect: "Connect", thisPc: "This computer", otherPc: "Another computer over SSH", seen: "Cards found", none: "No NVIDIA cards found here.",
  steps: "Put the card in, connect its power, install the NVIDIA driver and restart. gpuboard finds every card by itself, there is nothing to add by hand.",
  check: "To see what the driver sees, run this. A card that is missing here has a problem with power, the riser or the driver.",
  sshHow: "The other computer needs Linux, an NVIDIA driver and a login with an SSH key. Nothing is installed on it.", sshFirst: "Do this once on this computer: make a key, then send it there. ssh asks to accept the address and for the password.", sshHas: "Skip the first command if you already have a key.",
  address: "user@192.168.1.50", go: "Connect", back: "Back to this computer", connecting: "Connecting", sshFailed: "No connection over SSH",
  demoConnect: "This is a simulation on a web page, it cannot see your cards. Download gpuboard and start it on the computer with the cards.", openFile: "Open a .gguf file", reading: "Reading",
  noModels: "No models were found. gpuboard looks into Ollama, LM Studio, Hugging Face and llama.cpp folders. Start it with -models folder to add yours.",
  privateOnly: "The list of models works only when gpuboard listens on 127.0.0.1.", pickModel: "Choose a model, or drop a .gguf file here. The file stays on your computer.",
  badFile: "This file cannot be read", params: "Parameters", context: "Context", size: "Size", arch: "Architecture", types: "Weight formats", fitTitle: "Where it fits",
  fitAll: "Fits on the cards completely", fitPart: "Only part of it fits on the cards, the rest will run on the processor and slower", fitNone: "Does not fit on the cards", onCpu: "Stays in memory",
  fitNote: "This is a calculation from the file and the free memory, not a measurement. 1 GB on every card is left for working buffers.", fitDemo: "The cards here are from the simulation.",
  fitSplit: "This is one part of a split model, the calculation needs the whole model.", command: "Start command", copy: "Copy", copied: "Copied", weightsTitle: "Weights",
  mapHelp: "One column is one layer. Lighter means more bits per weight.", pickTensor: "Choose a cell to see the weights inside.",
  overview: "Strength of the weights across the whole tensor. Click to look closer.", closeUp: "Single weights, row {r}, column {c}", minus: "below zero", plus: "above zero",
  noPreview: "Weights in this format cannot be shown yet.", shape: "Shape", format: "Format", min: "Lowest", max: "Highest", mean: "Mean", std: "Deviation", read: "Read", used: "Takes up",
  ollamaNote: "Reported by Ollama, weights and cache together.",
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
  models: "Модели", connect: "Подключить", thisPc: "Этот компьютер", otherPc: "Другой компьютер по SSH", seen: "Найденные карты", none: "Карт NVIDIA здесь не видно.",
  steps: "Вставь карту, подключи питание, поставь драйвер NVIDIA и перезагрузись. gpuboard сам найдёт все карты, вручную добавлять ничего не нужно.",
  check: "Эта команда покажет, что видит драйвер. Если карты нет и здесь, дело в питании, райзере или драйвере.",
  sshHow: "На другом компьютере нужны Linux, драйвер NVIDIA и вход по SSH-ключу. Там ничего не устанавливается.", sshFirst: "Это делается один раз на этом компьютере: создай ключ и отправь его туда. ssh попросит подтвердить адрес и ввести пароль.", sshHas: "Если ключ уже есть, первую команду пропусти.",
  address: "user@192.168.1.50", go: "Подключиться", back: "Вернуться к этому компьютеру", connecting: "Подключаюсь", sshFailed: "Нет связи по SSH",
  demoConnect: "Это симуляция на странице сайта, твоих карт она не видит. Скачай gpuboard и запусти на компьютере с картами.", openFile: "Открыть файл .gguf", reading: "Читаю",
  noModels: "Моделей не нашлось. gpuboard ищет в папках Ollama, LM Studio, Hugging Face и llama.cpp. Свою папку добавь ключом -models папка.",
  privateOnly: "Список моделей работает, только когда gpuboard открыт на 127.0.0.1.", pickModel: "Выбери модель или брось сюда файл .gguf. Файл останется на твоём компьютере.",
  badFile: "Этот файл не читается", params: "Параметры", context: "Контекст", size: "Размер", arch: "Архитектура", types: "Форматы весов", fitTitle: "Куда поместится",
  fitAll: "Помещается на карты целиком", fitPart: "На карты поместится только часть, остальное пойдёт на процессор и будет медленнее", fitNone: "На карты не поместится", onCpu: "Останется в памяти",
  fitNote: "Это расчёт по файлу и свободной памяти, а не измерение. На каждой карте оставлен 1 ГБ под рабочие буферы.", fitDemo: "Карты здесь из симуляции.",
  fitSplit: "Это одна часть разрезанной модели, для расчёта нужна вся.", command: "Команда запуска", copy: "Скопировать", copied: "Скопировано", weightsTitle: "Веса",
  mapHelp: "Один столбец это один слой. Чем светлее, тем больше бит на вес.", pickTensor: "Выбери клетку, чтобы увидеть веса внутри.",
  overview: "Сила весов по всему тензору. Нажми, чтобы рассмотреть место.", closeUp: "Отдельные веса, строка {r}, столбец {c}", minus: "меньше нуля", plus: "больше нуля",
  noPreview: "Веса в этом формате пока не показать.", shape: "Форма", format: "Формат", min: "Меньше всего", max: "Больше всего", mean: "Среднее", std: "Разброс", read: "Прочитано", used: "Занимает",
  ollamaNote: "Сообщает Ollama, веса и кэш вместе.",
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
  models: "模型", connect: "连接", thisPc: "这台电脑", otherPc: "通过 SSH 连接另一台电脑", seen: "已找到的显卡", none: "这里没有找到 NVIDIA 显卡。", steps: "插好显卡，接好供电，安装 NVIDIA 驱动并重启。gpuboard 会自动找到所有显卡，无需手动添加。",
  check: "运行下面的命令可查看驱动识别到的显卡。如果列表里缺少某张卡，请检查供电、转接线或驱动。", sshHow: "另一台电脑需要 Linux、NVIDIA 驱动，并支持 SSH 密钥登录。不会在上面安装任何东西。", sshFirst: "只需在这台电脑上做一次：生成密钥，再发送过去。ssh 会要求确认地址并输入密码。", sshHas: "如果已经有密钥，可跳过第一条命令。", address: "user@192.168.1.50", go: "连接",
  back: "返回这台电脑", connecting: "正在连接", sshFailed: "SSH 连接失败", demoConnect: "这是网页上的模拟，看不到你的显卡。请下载 gpuboard，并在装有显卡的电脑上运行。", openFile: "打开 .gguf 文件", reading: "正在读取",
  noModels: "没有找到模型。gpuboard 会查找 Ollama、LM Studio、Hugging Face 和 llama.cpp 的文件夹。用 -models 文件夹 可以添加你自己的。", privateOnly: "只有当 gpuboard 监听 127.0.0.1 时才能查看模型列表。",
  pickModel: "选择一个模型，或把 .gguf 文件拖到这里。文件不会离开你的电脑。", badFile: "无法读取此文件", params: "参数量", context: "上下文", size: "大小", arch: "架构", types: "权重格式", fitTitle: "能放在哪里", fitAll: "可以完整放入显卡",
  fitPart: "只有一部分能放入显卡，其余由处理器运行，速度较慢", fitNone: "显卡放不下", onCpu: "留在内存中", fitNote: "这是根据文件和空闲显存算出的结果，不是实测。每张卡预留 1 GB 作为工作缓冲。", fitDemo: "这里的显卡来自模拟。", fitSplit: "这是分卷模型的其中一个文件，计算需要完整的模型。",
  command: "启动命令", copy: "复制", copied: "已复制", weightsTitle: "权重", mapHelp: "每一列是一层。越亮表示每个权重的位数越多。", pickTensor: "选择一个格子查看其中的权重。", overview: "整个张量中权重的强度。点击可放大查看。", closeUp: "单个权重，第 {r} 行，第 {c} 列",
  minus: "小于零", plus: "大于零", noPreview: "暂时无法显示这种格式的权重。", shape: "形状", format: "格式", min: "最小值", max: "最大值", mean: "平均值", std: "标准差", read: "已读取", used: "占用", ollamaNote: "数据来自 Ollama，包含权重和缓存。",
};

export const TEXT: Record<Lang, Text> = { en, zh, ru };

/** The language switch, in this order. "code" goes into the lang attribute, so browsers pick Chinese and not Japanese glyphs. */
export const LANGS: { id: Lang; name: string; code: string }[] = [
  { id: "en", name: "English", code: "en" }, { id: "zh", name: "中文", code: "zh-CN" }, { id: "ru", name: "Русский", code: "ru" },
];
