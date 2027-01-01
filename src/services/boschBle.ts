import type {
  BleConnectionState,
  BleDeviceDriver,
  BleLogEntry,
  BleMeasurementEvent,
} from '../types/measure';

export const BOSCH_SERVICE_UUID = '02a6c0d0-0451-4000-b000-fb3210111989';
export const BOSCH_CHAR_UUID = '02a6c0d1-0451-4000-b000-fb3210111989';
export const DEFAULT_AUTO_SYNC_HEX = 'C0 55 02 01 00 1A';
export const DEFAULT_REMOTE_TRIGGER_HEX = 'C0 40 00 EE';
export const DEFAULT_REMOTE_SYNC_HEX = 'C0 56 01 00 1E';
export const DEFAULT_LASER_ON_HEX = 'C0 41 00 96';
export const DEFAULT_LASER_OFF_HEX = 'C0 42 00 1E';
export const DEFAULT_BODY_OFFSET_MM = 119;
export const BOSCH_BODY_LENGTH_MM = 119;
export const ILDM_BODY_LENGTH_MM = 136;

// 圆方量尺宝（iLDM / 华盛昌公版）BLE 协议常量
export const ILDM_SERVICE_UUID = 0xfff0;
export const ILDM_TX_CHAR_UUID = 0xfff1;
export const ILDM_RX_CHAR_UUID = 0xfff2;
export const DEFAULT_ILDM_TRIGGER_HEX = 'D5 F0 E1 0D';

const ILDM_FRAME_LENGTH = 25;
const ILDM_EMPTY_SLOT = 0xefffffff;
const ILDM_MEASURING_SLOT = 0xeffffffe;
const ILDM_MAX_VALID_MM = 0xe0000000;
const ILDM_MEASURE_TIMEOUT_MS = 2500;
const ILDM_RX_BUFFER_MAX = 512;

export interface IldmParsedPacket {
  kind: 'valid' | 'measuring' | 'empty';
  s4: number;
  frameHex: string;
}

/**
 * 纯函数：将圆方量尺宝（iLDM）字节流分包追加到缓冲并提取所有完整 25 字节帧。
 * - 帧头：D5 F0，帧尾：0D，大端 uint32 槽位 S4 位于 Byte[20..23]（单位 mm）
 * - 自动过滤空值 0xEFFFFFFF 与测量中过渡帧 0xEFFFFFFE
 */
export function parseIldmChunk(
  buffer: number[],
  chunk: Uint8Array
): IldmParsedPacket[] {
  for (let i = 0; i < chunk.length; i++) {
    buffer.push(chunk[i]);
  }
  if (buffer.length > ILDM_RX_BUFFER_MAX) {
    buffer.splice(0, buffer.length - ILDM_RX_BUFFER_MAX);
  }

  const results: IldmParsedPacket[] = [];

  while (buffer.length >= ILDM_FRAME_LENGTH) {
    const headIdx = buffer.findIndex(
      (b, idx) => b === 0xd5 && buffer[idx + 1] === 0xf0
    );
    if (headIdx === -1) {
      // 保留最后一个字节，防止 D5 恰好被切在包尾
      if (buffer.length > 1) {
        buffer.splice(0, buffer.length - 1);
      }
      break;
    }
    if (headIdx > 0) {
      buffer.splice(0, headIdx);
    }
    if (buffer.length < ILDM_FRAME_LENGTH) {
      break;
    }

    if (buffer[24] !== 0x0d) {
      buffer.shift();
      continue;
    }

    const frame = new Uint8Array(buffer.splice(0, ILDM_FRAME_LENGTH));
    const dv = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const s4 = dv.getUint32(20, false);
    const frameHex = bytesToHex(frame);

    if (s4 === ILDM_MEASURING_SLOT) {
      results.push({ kind: 'measuring', s4, frameHex });
      continue;
    }
    if (s4 === ILDM_EMPTY_SLOT || s4 <= 0 || s4 >= ILDM_MAX_VALID_MM) {
      results.push({ kind: 'empty', s4, frameHex });
      continue;
    }
    results.push({ kind: 'valid', s4, frameHex });
  }

  return results;
}

const REMEMBERED_DEVICE_KEY = 'bosch-last-ble-device-v1';
const LASER_ARMED_TIMEOUT_MS = 45000;
const SIM_PRESETS_MM = [685, 920, 1250, 1580, 1872, 2140, 2410, 2840, 3260, 3895];
const MAX_LOGS = 24;
const AUTO_RECONNECT_MAX_ATTEMPTS = 5;
const AUTO_RECONNECT_DELAY_MS = 3500;

export interface RememberedBleDevice {
  id: string;
  name: string;
  driver?: BleDeviceDriver;
  savedAt: number;
}

export function getRememberedDevice(): RememberedBleDevice | null {
  try {
    const raw = localStorage.getItem(REMEMBERED_DEVICE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RememberedBleDevice>;
    if (typeof parsed.id === 'string' && parsed.id) {
      const driver: BleDeviceDriver | undefined =
        parsed.driver === 'bosch' || parsed.driver === 'ildm'
          ? parsed.driver
          : undefined;
      return {
        id: parsed.id,
        name:
          typeof parsed.name === 'string' && parsed.name
            ? parsed.name
            : driver === 'ildm'
            ? '圆方量尺宝'
            : 'Bosch GLM',
        driver,
        savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveRememberedDevice(device: BluetoothDevice, driver: BleDeviceDriver): void {
  try {
    const rec: RememberedBleDevice = {
      id: device.id,
      name: device.name || (driver === 'ildm' ? '圆方量尺宝' : 'Bosch GLM'),
      driver,
      savedAt: Date.now(),
    };
    localStorage.setItem(REMEMBERED_DEVICE_KEY, JSON.stringify(rec));
  } catch {
    // 忽略配额异常
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

export function hexToBytes(hexStr: string): Uint8Array<ArrayBuffer> {
  const cleaned = hexStr.replace(/0x/gi, '').replace(/[^0-9a-fA-F]/g, '');
  if (!cleaned) {
    throw new Error('HEX 指令为空');
  }
  if (cleaned.length % 2 !== 0) {
    throw new Error('HEX 长度必须为偶数');
  }
  const buffer = new ArrayBuffer(cleaned.length / 2);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function nowTimeStr(): string {
  const d = new Date();
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export interface BoschBleSnapshot {
  connectionState: BleConnectionState;
  activeDriver: BleDeviceDriver | null;
  deviceName: string;
  rememberedDevice: RememberedBleDevice | null;
  canReconnect: boolean;
  wasUnexpectedDisconnect: boolean;
  laserArmed: boolean;
  ildmMeasuring: boolean;
  deductBodyOnce: boolean;
  bodyLengthMm: number;
  lastHeartbeatAt: number | null;
  lastMeasurement: BleMeasurementEvent | null;
  reconnectAttempt: number;
  logs: BleLogEntry[];
}

type Listener = (snapshot: BoschBleSnapshot) => void;
type MeasurementListener = (event: BleMeasurementEvent) => void;
type HeartbeatListener = (timestamp: number) => void;
type NoticeListener = (notice: { level: 'info' | 'warn'; message: string }) => void;

export class BoschBleService {
  private device: BluetoothDevice | null = null;
  private txCharacteristic: BluetoothRemoteGATTCharacteristic | null = null;
  private rxCharacteristic: BluetoothRemoteGATTCharacteristic | null = null;
  private activeDriver: BleDeviceDriver | null = null;
  private boundDisconnect = this.handleDisconnect.bind(this);
  private boundNotification = this.handleNotification.bind(this);
  private disconnectBoundDevice: BluetoothDevice | null = null;

  private connectionState: BleConnectionState = 'disconnected';
  private deviceName = '';
  private rememberedDevice: RememberedBleDevice | null = getRememberedDevice();
  private manualDisconnect = false;
  private wasUnexpectedDisconnect = false;
  private laserArmed = false;
  private laserTimeoutTimer: number | null = null;
  private measureResetTimer: number | null = null;
  private ildmMeasuring = false;
  private ildmMeasureTimer: number | null = null;
  private ildmRxBuffer: number[] = [];
  private deductBodyOnce = false;
  private lastHeartbeatAt: number | null = null;
  private lastSyncTriggerSentAt = 0;
  private lastMeasurement: BleMeasurementEvent | null = null;

  // 运行时可配置参数
  private autoSyncHex = DEFAULT_AUTO_SYNC_HEX;
  private remoteBodyOffsetMm = DEFAULT_BODY_OFFSET_MM;
  private calibrationOffsetMm = 0;
  private ildmCalibrationOffsetMm = 0;
  private ildmTriggerHex = DEFAULT_ILDM_TRIGGER_HEX;
  private preferMinOnMinMaxFrame = true;

  // 完整帧去重（防止 indication 重传导致重复录入）
  private lastC055Hex = '';
  private lastC055Time = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private connectInFlight = false;
  private logs: BleLogEntry[] = [];

  private stateListeners = new Set<Listener>();
  private measurementListeners = new Set<MeasurementListener>();
  private heartbeatListeners = new Set<HeartbeatListener>();
  private noticeListeners = new Set<NoticeListener>();

  isSupported(): boolean {
    return typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);
  }

  getBodyLengthMm(driver?: BleDeviceDriver | null): number {
    const resolved = driver ?? this.activeDriver ?? this.rememberedDevice?.driver;
    return resolved === 'ildm' ? ILDM_BODY_LENGTH_MM : BOSCH_BODY_LENGTH_MM;
  }

  getSnapshot(): BoschBleSnapshot {
    return {
      connectionState: this.connectionState,
      activeDriver: this.activeDriver,
      deviceName: this.deviceName,
      rememberedDevice: this.rememberedDevice,
      canReconnect: Boolean(this.device),
      wasUnexpectedDisconnect: this.wasUnexpectedDisconnect,
      laserArmed: this.laserArmed,
      ildmMeasuring: this.ildmMeasuring,
      deductBodyOnce: this.deductBodyOnce,
      bodyLengthMm: this.getBodyLengthMm(),
      lastHeartbeatAt: this.lastHeartbeatAt,
      lastMeasurement: this.lastMeasurement,
      reconnectAttempt: this.reconnectAttempt,
      logs: [...this.logs],
    };
  }

  /** 单次扣除机身长度开关：仅在 false ↔ true 间切换，绝不叠加扣减或转为持续模式 */
  toggleDeductBodyOnce(): boolean {
    if (this.deductBodyOnce) {
      this.deductBodyOnce = false;
      this.pushLog('SYS', '已取消单次扣除机身长度');
      this.emitState();
      return false;
    }
    this.deductBodyOnce = true;
    this.pushLog(
      'SYS',
      `已开启单次扣除机身长度 (-${this.getBodyLengthMm()}mm)，仅对下一次测量生效`
    );
    this.emitState();
    return true;
  }

  /** 复位单次扣除机身长度状态（在测量失败、取消、断连、切换设备/照片等场景自动调用） */
  cancelDeductBodyOnce(reason?: string, notifyWarn = false): void {
    if (!this.deductBodyOnce) {
      return;
    }
    this.deductBodyOnce = false;
    if (reason) {
      this.pushLog('SYS', reason);
      if (notifyWarn) {
        this.emitNotice('warn', reason);
      }
    }
    this.emitState();
  }

  subscribeState(cb: Listener): () => void {
    this.stateListeners.add(cb);
    cb(this.getSnapshot());
    return () => this.stateListeners.delete(cb);
  }

  subscribeMeasurement(cb: MeasurementListener): () => void {
    this.measurementListeners.add(cb);
    return () => this.measurementListeners.delete(cb);
  }

  subscribeHeartbeat(cb: HeartbeatListener): () => void {
    this.heartbeatListeners.add(cb);
    return () => this.heartbeatListeners.delete(cb);
  }

  subscribeNotice(cb: NoticeListener): () => void {
    this.noticeListeners.add(cb);
    return () => this.noticeListeners.delete(cb);
  }

  configure(opts: {
    autoSyncHex?: string;
    remoteBodyOffsetMm?: number;
    calibrationOffsetMm?: number;
    ildmCalibrationOffsetMm?: number;
    ildmTriggerHex?: string;
    preferMinOnMinMaxFrame?: boolean;
  }): void {
    if (opts.autoSyncHex?.trim()) {
      this.autoSyncHex = opts.autoSyncHex.trim();
    }
    if (typeof opts.remoteBodyOffsetMm === 'number' && Number.isFinite(opts.remoteBodyOffsetMm)) {
      this.remoteBodyOffsetMm = Math.round(opts.remoteBodyOffsetMm);
    }
    if (typeof opts.calibrationOffsetMm === 'number' && Number.isFinite(opts.calibrationOffsetMm)) {
      this.calibrationOffsetMm = Math.round(opts.calibrationOffsetMm);
    }
    if (
      typeof opts.ildmCalibrationOffsetMm === 'number' &&
      Number.isFinite(opts.ildmCalibrationOffsetMm)
    ) {
      this.ildmCalibrationOffsetMm = Math.round(opts.ildmCalibrationOffsetMm);
    }
    if (opts.ildmTriggerHex?.trim()) {
      this.ildmTriggerHex = opts.ildmTriggerHex.trim();
    }
    if (typeof opts.preferMinOnMinMaxFrame === 'boolean') {
      this.preferMinOnMinMaxFrame = opts.preferMinOnMinMaxFrame;
    }
  }

  setAutoSyncHex(hex: string): void {
    if (hex.trim()) {
      this.autoSyncHex = hex.trim();
    }
  }

  forgetRememberedDevice(): void {
    try {
      localStorage.removeItem(REMEMBERED_DEVICE_KEY);
    } catch {
      // 忽略异常
    }
    this.rememberedDevice = null;
    this.cancelAutoReconnect();
    this.pushLog('SYS', '已清除记忆设备，下次需重新手动扫描连接');
    this.emitState();
  }

  private emitState(): void {
    const snap = this.getSnapshot();
    this.stateListeners.forEach((cb) => cb(snap));
  }

  private emitNotice(level: 'info' | 'warn', message: string): void {
    this.noticeListeners.forEach((cb) => cb({ level, message }));
  }

  private pushLog(type: BleLogEntry['type'], message: string, hex?: string): void {
    this.logs.unshift({
      time: nowTimeStr(),
      type,
      message,
      hex,
    });
    if (this.logs.length > MAX_LOGS) {
      this.logs.length = MAX_LOGS;
    }
    this.emitState();
  }

  clearLogs(): void {
    this.logs = [];
    this.emitState();
  }

  private clearLaserArmed(emit = false): void {
    if (this.laserTimeoutTimer !== null) {
      window.clearTimeout(this.laserTimeoutTimer);
      this.laserTimeoutTimer = null;
    }
    if (this.measureResetTimer !== null) {
      window.clearTimeout(this.measureResetTimer);
      this.measureResetTimer = null;
    }
    if (this.laserArmed) {
      this.laserArmed = false;
      if (emit) this.emitState();
    }
  }

  private armLaserTimeout(): void {
    if (this.laserTimeoutTimer !== null) {
      window.clearTimeout(this.laserTimeoutTimer);
    }
    this.laserTimeoutTimer = window.setTimeout(() => {
      this.laserTimeoutTimer = null;
      if (this.laserArmed) {
        this.laserArmed = false;
        this.pushLog('SYS', '激光瞄准状态已自动超时复位');
        this.cancelDeductBodyOnce('激光瞄准超时，已自动复位单次扣机身', true);
        this.emitState();
      }
    }, LASER_ARMED_TIMEOUT_MS);
  }

  private clearIldmMeasuring(emit = false): void {
    if (this.ildmMeasureTimer !== null) {
      window.clearTimeout(this.ildmMeasureTimer);
      this.ildmMeasureTimer = null;
    }
    if (this.ildmMeasuring) {
      this.ildmMeasuring = false;
      if (emit) this.emitState();
    }
  }

  private cancelAutoReconnect(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /**
   * 温和、单次的自动重连尝试：
   * - startup：刚打开软件时，仅当浏览器支持 getDevices() 持久授权时尝试静默直连 1 次；
   * - resume：切回前台时，仅在之前确实连着且意外断连（wasUnexpectedDisconnect）时尝试恢复 1 次；
   * - 若已处于健康连接态，绝不做任何干预。
   */
  async tryAutoConnect(reason: 'startup' | 'resume' = 'startup'): Promise<boolean> {
    if (
      this.connectionState === 'connected' &&
      this.device?.gatt?.connected &&
      this.rxCharacteristic &&
      this.txCharacteristic
    ) {
      return true;
    }

    if (
      !this.isSupported() ||
      this.manualDisconnect ||
      this.connectInFlight ||
      this.connectionState === 'connecting' ||
      this.connectionState === 'reconnecting'
    ) {
      return false;
    }

    if (reason === 'resume') {
      if (!this.device || !this.wasUnexpectedDisconnect) {
        return false;
      }
      this.connectionState = 'reconnecting';
      this.emitState();
      try {
        this.pushLog('SYS', `切回前台，尝试恢复 ${this.deviceName || '测距仪'}...`);
        await this.attachAndConnectDevice(this.device);
        return true;
      } catch {
        this.connectionState = 'disconnected';
        this.wasUnexpectedDisconnect = true;
        this.emitState();
        return false;
      }
    }

    // startup：若内存中已有设备直接跳过，否则通过持久授权 API 静默查找 1 次
    if (this.device) {
      return false;
    }
    const getDevices = navigator.bluetooth?.getDevices;
    if (typeof getDevices !== 'function') {
      return false;
    }

    try {
      const devices = await getDevices.call(navigator.bluetooth);
      if (!devices || devices.length === 0) {
        return false;
      }

      const remembered = this.rememberedDevice ?? getRememberedDevice();
      const target =
        (remembered && devices.find((d) => d.id === remembered.id)) ||
        devices.find((d) => /bosch|glm|ildm/i.test(d.name || '')) ||
        devices[0];

      if (!target) return false;

      this.device = target;
      this.deviceName = target.name || remembered?.name || '测距仪';
      this.connectionState = 'reconnecting';
      this.pushLog('SYS', `发现已授权设备：${this.deviceName}，静默尝试直连...`);
      this.emitState();

      try {
        await this.attachAndConnectDevice(target);
        return true;
      } catch {
        this.connectionState = 'disconnected';
        this.pushLog('SYS', '设备暂未唤醒，可手动点击“连蓝牙”或“重连”');
        this.emitState();
        return false;
      }
    } catch (err) {
      const error = err as Error;
      this.pushLog('SYS', `自动连接跳过：${error.message}`);
      return false;
    }
  }

  async connect(acceptAll = false, autoSyncHex?: string): Promise<BleDeviceDriver> {
    if (!this.isSupported() || !navigator.bluetooth) {
      const msg = '当前浏览器不支持 Web Bluetooth（请使用安卓 Chrome 并通过 HTTPS 访问）';
      this.pushLog('ERR', msg);
      throw new Error(msg);
    }

    if (autoSyncHex?.trim()) {
      this.autoSyncHex = autoSyncHex.trim();
    }

    this.cancelAutoReconnect();
    this.manualDisconnect = false;
    this.wasUnexpectedDisconnect = false;
    this.connectionState = 'connecting';
    this.emitState();

    try {
      const options: RequestDeviceOptions = acceptAll
        ? {
            acceptAllDevices: true,
            optionalServices: [BOSCH_SERVICE_UUID, ILDM_SERVICE_UUID],
          }
        : {
            filters: [
              { services: [BOSCH_SERVICE_UUID] },
              { services: [ILDM_SERVICE_UUID] },
              { namePrefix: 'iLDM' },
              { namePrefix: 'ILDM' },
            ],
            optionalServices: [BOSCH_SERVICE_UUID, ILDM_SERVICE_UUID],
          };

      this.pushLog(
        'SYS',
        acceptAll
          ? '扫描所有附近蓝牙设备...'
          : '自动扫描博世 GLM / 圆方量尺宝 (iLDM)...'
      );
      const device = await navigator.bluetooth.requestDevice(options);
      return await this.attachAndConnectDevice(device);
    } catch (err) {
      const error = err as Error;
      this.connectionState = 'disconnected';
      if (error.name === 'NotFoundError') {
        this.pushLog('SYS', '已取消设备选择');
      } else {
        this.pushLog('ERR', `蓝牙连接失败: ${error.message}`);
      }
      this.emitState();
      throw err;
    }
  }

  private async attachAndConnectDevice(device: BluetoothDevice): Promise<BleDeviceDriver> {
    if (this.connectInFlight) {
      if (this.activeDriver) return this.activeDriver;
      throw new Error('正在连接中，请稍候');
    }
    this.connectInFlight = true;
    try {
      if (this.disconnectBoundDevice && this.disconnectBoundDevice !== device) {
        try {
          this.disconnectBoundDevice.removeEventListener(
            'gattserverdisconnected',
            this.boundDisconnect
          );
        } catch {
          // 忽略旧设备清理错误
        }
        this.disconnectBoundDevice = null;
      }

      this.device = device;
      const fallbackName = this.rememberedDevice?.name || '测距仪';
      this.deviceName = device.name || fallbackName;

      if (this.disconnectBoundDevice !== device) {
        device.addEventListener('gattserverdisconnected', this.boundDisconnect);
        this.disconnectBoundDevice = device;
      }

      if (!device.gatt) {
        throw new Error('所选设备不支持 GATT');
      }

      const server = await device.gatt.connect();

      // 按设备名与记忆驱动决定探测顺序，两种协议服务 UUID 互不冲突
      const preferIldm =
        /^ildm/i.test(device.name || '') ||
        (this.rememberedDevice?.id === device.id &&
          this.rememberedDevice.driver === 'ildm');
      const probeOrder: BleDeviceDriver[] = preferIldm
        ? ['ildm', 'bosch']
        : ['bosch', 'ildm'];

      let matchedDriver: BleDeviceDriver | null = null;
      let txChar: BluetoothRemoteGATTCharacteristic | null = null;
      let rxChar: BluetoothRemoteGATTCharacteristic | null = null;

      for (const candidate of probeOrder) {
        if (candidate === 'ildm') {
          try {
            const service = await server.getPrimaryService(ILDM_SERVICE_UUID);
            const tx = await service.getCharacteristic(ILDM_TX_CHAR_UUID);
            const rx = await service.getCharacteristic(ILDM_RX_CHAR_UUID);
            txChar = tx;
            rxChar = rx;
            matchedDriver = 'ildm';
            break;
          } catch {
            // 非圆方量尺宝，继续尝试博世
          }
        } else {
          try {
            const service = await server.getPrimaryService(BOSCH_SERVICE_UUID);
            const ch = await service.getCharacteristic(BOSCH_CHAR_UUID);
            txChar = ch;
            rxChar = ch;
            matchedDriver = 'bosch';
            break;
          } catch {
            // 非博世 GLM，继续尝试圆方
          }
        }
      }

      if (!matchedDriver || !txChar || !rxChar) {
        throw new Error('未在所选设备上找到博世 GLM 或圆方量尺宝 (0xFFF0) 测距服务');
      }

      if (this.rxCharacteristic && this.rxCharacteristic !== rxChar) {
        try {
          this.rxCharacteristic.removeEventListener(
            'characteristicvaluechanged',
            this.boundNotification
          );
        } catch {
          // 忽略
        }
      }

      try {
        rxChar.removeEventListener('characteristicvaluechanged', this.boundNotification);
      } catch {
        // 忽略
      }

      this.activeDriver = matchedDriver;
      this.txCharacteristic = txChar;
      this.rxCharacteristic = rxChar;
      this.ildmRxBuffer = [];
      this.clearIldmMeasuring(false);
      this.clearLaserArmed(false);
      this.cancelDeductBodyOnce();
      this.deviceName =
        device.name || (matchedDriver === 'ildm' ? '圆方量尺宝' : 'Bosch GLM');

      await rxChar.startNotifications();
      rxChar.addEventListener('characteristicvaluechanged', this.boundNotification);

      // 记住已成功连接的设备及其协议类型
      saveRememberedDevice(device, matchedDriver);
      this.rememberedDevice = getRememberedDevice();

      this.cancelAutoReconnect();
      this.connectionState = 'connected';
      this.reconnectAttempt = 0;
      this.wasUnexpectedDisconnect = false;

      if (matchedDriver === 'ildm') {
        this.pushLog(
          'SYS',
          `已连接圆方量尺宝 ${this.deviceName} 并开启 0xFFF2 通知`
        );
      } else {
        this.pushLog('SYS', `已连接 ${this.deviceName} 并开启 Notify/Indicate`);
        // 博世专属：激活自动同步推送（解锁实体测量键与 C0 56 远程按键帧）
        try {
          await this.writeHex(this.autoSyncHex, '自动同步握手 (Auto-Sync)');
        } catch (err) {
          const error = err as Error;
          this.pushLog('ERR', `Auto-Sync 握手发送失败: ${error.message}`);
        }
      }
      this.emitState();
      return matchedDriver;
    } finally {
      this.connectInFlight = false;
    }
  }

  async reconnect(): Promise<BleDeviceDriver> {
    if (!this.device) {
      throw new Error('尚未连接过设备，请先扫描连接');
    }
    if (this.connectInFlight) {
      if (this.activeDriver) return this.activeDriver;
      throw new Error('正在重连中，请稍候');
    }
    this.cancelAutoReconnect();
    this.manualDisconnect = false;
    this.connectionState = 'reconnecting';
    this.emitState();

    try {
      this.pushLog('SYS', `正在重连 ${this.deviceName || '测距仪'}...`);
      return await this.attachAndConnectDevice(this.device);
    } catch (err) {
      const error = err as Error;
      this.connectionState = 'disconnected';
      this.wasUnexpectedDisconnect = true;
      this.pushLog('ERR', `重连失败: ${error.message}`);
      this.emitState();
      throw err;
    }
  }

  disconnect(): void {
    this.cancelAutoReconnect();
    this.manualDisconnect = true;
    this.wasUnexpectedDisconnect = false;
    this.reconnectAttempt = 0;
    this.clearLaserArmed(false);
    this.clearIldmMeasuring(false);
    this.cancelDeductBodyOnce('已断开连接，自动复位单次扣机身');
    if (this.device?.gatt?.connected) {
      this.device.gatt.disconnect();
      this.pushLog('SYS', '已主动断开蓝牙连接');
    } else {
      this.cleanupChar();
      this.connectionState = 'disconnected';
      this.emitState();
    }
  }

  private cleanupChar(): void {
    if (this.rxCharacteristic) {
      try {
        this.rxCharacteristic.removeEventListener(
          'characteristicvaluechanged',
          this.boundNotification
        );
      } catch {
        // 忽略
      }
    }
    this.txCharacteristic = null;
    this.rxCharacteristic = null;
    this.activeDriver = null;
    this.ildmRxBuffer = [];
    this.clearIldmMeasuring(false);
  }

  private handleDisconnect(): void {
    this.cleanupChar();
    this.clearLaserArmed(false);
    this.connectionState = 'disconnected';

    if (this.manualDisconnect) {
      this.wasUnexpectedDisconnect = false;
      this.cancelDeductBodyOnce('已断开连接，自动复位单次扣机身');
      this.emitState();
      return;
    }

    this.wasUnexpectedDisconnect = true;
    this.cancelDeductBodyOnce('连接中断，已自动复位单次扣机身', true);
    this.pushLog('SYS', '设备已休眠或意外断开，可点顶部“一键重连”');
    this.emitState();
    this.scheduleAutoReconnect();
  }

  private scheduleAutoReconnect(): void {
    if (
      !this.device ||
      this.manualDisconnect ||
      this.connectInFlight ||
      this.reconnectAttempt >= AUTO_RECONNECT_MAX_ATTEMPTS
    ) {
      return;
    }
    this.cancelAutoReconnect();

    this.reconnectTimer = window.setTimeout(async () => {
      if (
        this.manualDisconnect ||
        this.connectInFlight ||
        !this.device ||
        this.connectionState === 'connected'
      ) {
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      this.reconnectAttempt += 1;
      this.connectionState = 'reconnecting';
      this.emitState();
      try {
        await this.attachAndConnectDevice(this.device);
      } catch {
        this.connectionState = 'disconnected';
        this.wasUnexpectedDisconnect = true;
        this.emitState();
        this.scheduleAutoReconnect();
      }
    }, AUTO_RECONNECT_DELAY_MS);
  }

  async writeHex(hexStr: string, label = '指令'): Promise<void> {
    if (!this.txCharacteristic || this.connectionState !== 'connected') {
      throw new Error('蓝牙未连接');
    }
    const bytes = hexToBytes(hexStr);
    const formatted = bytesToHex(bytes);
    const ch = this.txCharacteristic;

    if (ch.properties.write && typeof ch.writeValueWithResponse === 'function') {
      try {
        await ch.writeValueWithResponse(bytes);
        this.pushLog('TX', `${label} (WithResp)`, formatted);
        return;
      } catch (err) {
        const error = err as Error;
        this.pushLog('ERR', `WithResp 失败，降级尝试: ${error.message}`, formatted);
      }
    }

    if (typeof ch.writeValueWithoutResponse === 'function') {
      try {
        await ch.writeValueWithoutResponse(bytes);
        this.pushLog('TX', `${label} (WithoutResp)`, formatted);
        return;
      } catch (err) {
        const error = err as Error;
        this.pushLog('ERR', `WithoutResp 失败，尝试 writeValue: ${error.message}`, formatted);
      }
    }

    if (typeof ch.writeValue === 'function') {
      await ch.writeValue(bytes);
      this.pushLog('TX', `${label} (writeValue)`, formatted);
      return;
    }

    throw new Error('特征值不支持写入操作');
  }

  /** 圆方量尺宝（iLDM）：向 0xFFF1 发送 D5 F0 E1 0D 单次触发亮红点测距 */
  async triggerIldmMeasure(hexStr?: string): Promise<void> {
    if (
      this.connectionState !== 'connected' ||
      this.activeDriver !== 'ildm' ||
      !this.txCharacteristic
    ) {
      throw new Error('圆方量尺宝未连接');
    }
    if (this.ildmMeasuring) {
      return;
    }
    this.ildmMeasuring = true;
    if (this.ildmMeasureTimer !== null) {
      window.clearTimeout(this.ildmMeasureTimer);
    }
    this.ildmMeasureTimer = window.setTimeout(() => {
      this.ildmMeasureTimer = null;
      this.clearIldmMeasuring(true);
      this.cancelDeductBodyOnce('圆方测距超时或失败，已自动复位单次扣机身', true);
    }, ILDM_MEASURE_TIMEOUT_MS);
    this.emitState();

    try {
      await this.writeHex(hexStr?.trim() || this.ildmTriggerHex, '圆方遥控测距');
    } catch (err) {
      this.clearIldmMeasuring(true);
      this.cancelDeductBodyOnce('圆方测距指令失败，已自动复位单次扣机身');
      throw err;
    }
  }

  /** 推荐方式：发送 C0 56 01 00 1E 模拟实体测量键（发哔声、亮激光、屏显、按机身基准推送 C0 55） */
  async triggerSyncButton(hexStr = DEFAULT_REMOTE_SYNC_HEX): Promise<'aimed' | 'measuring'> {
    this.lastSyncTriggerSentAt = Date.now();
    const wasArmed = this.laserArmed;
    try {
      await this.writeHex(
        hexStr,
        wasArmed ? '模拟测量键(测距出数)' : '模拟测量键(开激光瞄准)'
      );
    } catch (err) {
      this.cancelDeductBodyOnce('测距指令发送失败，已自动复位单次扣机身');
      throw err;
    }

    if (!wasArmed) {
      this.laserArmed = true;
      this.armLaserTimeout();
      this.emitState();
      return 'aimed';
    }

    // 第 2 下发出后等待 C0 55 帧返回；2.5 秒未收到则自动复位防按钮卡死
    if (this.measureResetTimer !== null) {
      window.clearTimeout(this.measureResetTimer);
    }
    this.measureResetTimer = window.setTimeout(() => {
      this.measureResetTimer = null;
      this.clearLaserArmed(true);
      this.cancelDeductBodyOnce('测距超时，已自动复位单次扣机身', true);
    }, 2500);
    return 'measuring';
  }

  async turnLaserOn(hexStr = DEFAULT_LASER_ON_HEX): Promise<void> {
    try {
      await this.writeHex(hexStr, '开启激光瞄准');
    } catch (err) {
      this.cancelDeductBodyOnce('开激光失败，已自动复位单次扣机身');
      throw err;
    }
    this.clearLaserArmed(false);
    this.laserArmed = true;
    this.armLaserTimeout();
    this.emitState();
  }

  async turnLaserOff(hexStr = DEFAULT_LASER_OFF_HEX): Promise<void> {
    try {
      if (
        this.txCharacteristic &&
        this.connectionState === 'connected' &&
        this.activeDriver === 'bosch'
      ) {
        await this.writeHex(hexStr, '关闭激光');
      }
    } catch (err) {
      const error = err as Error;
      this.pushLog('ERR', `关闭激光指令失败: ${error.message}`);
    } finally {
      this.clearLaserArmed(true);
      this.cancelDeductBodyOnce('已取消激光测距，自动复位单次扣机身');
    }
  }

  async triggerRemoteMeasure(hexStr = DEFAULT_REMOTE_TRIGGER_HEX): Promise<void> {
    try {
      await this.writeHex(hexStr, '远程单次测距(兼容)');
    } catch (err) {
      this.cancelDeductBodyOnce('远程测距失败，已自动复位单次扣机身');
      throw err;
    } finally {
      this.clearLaserArmed(true);
    }
  }

  private handleIldmNotification(bytes: Uint8Array): void {
    const packets = parseIldmChunk(this.ildmRxBuffer, bytes);
    for (const pkt of packets) {
      if (pkt.kind === 'measuring') {
        this.pushLog('RX', '圆方测距中过渡帧（已忽略）', pkt.frameHex);
        continue;
      }
      if (pkt.kind === 'empty') {
        this.clearIldmMeasuring(false);
        this.cancelDeductBodyOnce('圆方测距无效或已取消，自动复位单次扣机身', true);
        continue;
      }
      this.clearIldmMeasuring(false);
      const calOffset = this.ildmCalibrationOffsetMm;
      const finalMm = Math.max(0, pkt.s4 + calOffset);
      this.dispatchMeasurement({
        mm: finalMm,
        meters: finalMm / 1000,
        rawHex: pkt.frameHex,
        protocol: 'ILDM',
        driver: 'ildm',
        timestamp: Date.now(),
        rawMm: pkt.s4,
        bodyOffsetAppliedMm: 0,
        calibrationOffsetMm: calOffset,
      });
    }
  }

  private handleNotification(event: Event): void {
    const target = event.target as BluetoothRemoteGATTCharacteristic | null;
    const dv = target?.value;
    if (!dv) return;

    const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);

    // 圆方量尺宝（iLDM）25 字节分包字节流驱动
    if (this.activeDriver === 'ildm') {
      this.handleIldmNotification(bytes);
      return;
    }

    const hex = bytesToHex(bytes);
    const now = Date.now();

    // 1. 静默过滤心跳帧（如 C0 11 00 3A），仅用于刷新在线呼吸灯
    if (bytes.length === 4 && bytes[0] === 0xc0 && bytes[1] === 0x11) {
      this.lastHeartbeatAt = now;
      this.heartbeatListeners.forEach((cb) => cb(now));
      return;
    }

    // 2. 检测短应答错误帧（例如固件不支持 C0 56 时返回的非 00 状态码）
    if (bytes.length >= 2 && bytes.length <= 4 && bytes[0] !== 0xc0) {
      const status = bytes[0] & 0x3f;
      if (status !== 0 && now - this.lastSyncTriggerSentAt < 1800) {
        this.pushLog('ERR', `设备拒绝了远程按键指令 (status=0x${status.toString(16).toUpperCase()})，可在设置切换兼容模式`, hex);
        this.emitNotice('warn', '当前固件可能不支持 C0 56 模拟按键，请在设置中切换为「底层静音兼容 (+119mm)」');
        this.clearLaserArmed(true);
        this.cancelDeductBodyOnce();
        return;
      }
      if (status === 0 && bytes[1] === 0x00) {
        this.pushLog('RX', '指令确认 OK', hex);
        return;
      }
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // 3. 实体键 / C0 56 模拟按键主动推送帧：C0 55 10 <type> ...
    if (bytes.length >= 11 && bytes[0] === 0xc0 && bytes[1] === 0x55) {
      const frameType = bytes[3];

      // 激光开/关事件
      if (frameType === 0x02) {
        this.pushLog('RX', '激光状态变更事件', hex);
        return;
      }
      // 模式切换事件
      if (frameType === 0xf2) {
        this.pushLog('RX', '设备模式切换事件', hex);
        return;
      }
      // 测量失败
      if (frameType === 0xfe) {
        this.clearLaserArmed(true);
        this.cancelDeductBodyOnce();
        this.pushLog('ERR', '测量失败（距离过近/过远或信号不足）', hex);
        this.emitNotice('warn', '测距失败：请检查目标距离与反射面');
        return;
      }

      // 完整字节帧短期去重，防止 indication 重传导致重复录入
      if (this.lastC055Hex === hex && now - this.lastC055Time < 400) {
        return;
      }

      const val1 = view.getFloat32(7, true);
      const isValidMeters = (m: number) => Number.isFinite(m) && m >= 0.02 && m <= 150;

      // 兼容 C0 55 10 0A 连续 Min/Max 多值帧及携带辅助浮点字段的 C0 55 帧
      let rawMinMm: number | undefined;
      let rawMaxMm: number | undefined;
      const candidates: number[] = [];
      if (isValidMeters(val1)) {
        candidates.push(Math.round(val1 * 1000));
      }

      if (bytes.length >= 19) {
        const val2 = view.getFloat32(11, true);
        const val3 = view.getFloat32(15, true);
        if (isValidMeters(val2)) candidates.push(Math.round(val2 * 1000));
        if (isValidMeters(val3)) candidates.push(Math.round(val3 * 1000));

        if (candidates.length >= 2) {
          const minC = Math.min(...candidates);
          const maxC = Math.max(...candidates);
          if (frameType === 0x0a || maxC > minC) {
            rawMinMm = minC;
            rawMaxMm = maxC;
          }
        }
      }

      if (isValidMeters(val1) || rawMinMm !== undefined) {
        this.lastC055Hex = hex;
        this.lastC055Time = now;
        const primaryRawMm = isValidMeters(val1)
          ? Math.round(val1 * 1000)
          : (rawMinMm as number);
        const minMm =
          rawMinMm !== undefined ? Math.max(0, rawMinMm + this.calibrationOffsetMm) : undefined;
        const maxMm =
          rawMaxMm !== undefined ? Math.max(0, rawMaxMm + this.calibrationOffsetMm) : undefined;
        const useMin =
          frameType === 0x0a && this.preferMinOnMinMaxFrame && minMm !== undefined;
        const rawMm = useMin && rawMinMm !== undefined ? rawMinMm : primaryRawMm;
        const finalMm = Math.max(0, rawMm + this.calibrationOffsetMm);

        this.dispatchMeasurement({
          mm: finalMm,
          meters: finalMm / 1000,
          rawHex: hex,
          protocol: 'C055',
          driver: 'bosch',
          timestamp: now,
          rawMm,
          bodyOffsetAppliedMm: 0,
          calibrationOffsetMm: this.calibrationOffsetMm,
          frameType,
          minMm,
          maxMm,
        });
      } else {
        this.pushLog('RX', `收到 C0 55 帧(type=0x${frameType.toString(16)}) 距离越界: ${val1}`, hex);
        this.cancelDeductBodyOnce('测距结果越界，已自动复位单次扣机身', true);
      }
      return;
    }

    // 4. 底层静音前基准触发响应帧：00 04 ...（自动补偿机身尺寸 119mm）
    if (bytes.length >= 6 && bytes[0] === 0x00 && bytes[1] === 0x04) {
      const rawUint32 = view.getUint32(2, true);
      const rawMeters = rawUint32 / 20000;
      const rawMm = Math.round(rawUint32 * 0.05);
      if (Number.isFinite(rawMeters) && rawMeters >= 0.02 && rawMeters <= 150) {
        const bodyOffset = this.remoteBodyOffsetMm;
        const finalMm = Math.max(0, rawMm + bodyOffset + this.calibrationOffsetMm);
        this.dispatchMeasurement({
          mm: finalMm,
          meters: finalMm / 1000,
          rawHex: hex,
          protocol: '0004',
          driver: 'bosch',
          timestamp: now,
          rawMm,
          bodyOffsetAppliedMm: bodyOffset,
          calibrationOffsetMm: this.calibrationOffsetMm,
        });
      } else {
        this.pushLog('RX', `收到 00 04 帧但距离越界: ${rawMeters}`, hex);
        this.cancelDeductBodyOnce('测距结果越界，已自动复位单次扣机身', true);
      }
      return;
    }

    this.pushLog('RX', `收到未识别帧 (${bytes.length}B)`, hex);
  }

  private dispatchMeasurement(evt: BleMeasurementEvent): void {
    this.clearLaserArmed(false);
    let finalEvt = evt;
    if (this.deductBodyOnce) {
      this.deductBodyOnce = false;
      const deductMm = this.getBodyLengthMm(evt.driver);
      const rawBeforeDeduct = evt.mm;
      const adjustedMm = Math.max(0, rawBeforeDeduct - deductMm);
      const adjustedMinMm =
        evt.minMm !== undefined ? Math.max(0, evt.minMm - deductMm) : undefined;
      const adjustedMaxMm =
        evt.maxMm !== undefined ? Math.max(0, evt.maxMm - deductMm) : undefined;
      finalEvt = {
        ...evt,
        mm: adjustedMm,
        meters: adjustedMm / 1000,
        bodyDeductedMm: deductMm,
        ...(adjustedMinMm !== undefined ? { minMm: adjustedMinMm } : {}),
        ...(adjustedMaxMm !== undefined ? { maxMm: adjustedMaxMm } : {}),
      };
      if (rawBeforeDeduct < deductMm) {
        this.emitNotice(
          'warn',
          `实测 ${rawBeforeDeduct}mm 小于机身长度 ${deductMm}mm，已归零并自动复位单次扣机身`
        );
      }
    }

    this.lastMeasurement = finalEvt;
    const offsetDetails: string[] = [];
    if (finalEvt.bodyOffsetAppliedMm) {
      offsetDetails.push(`机身+${finalEvt.bodyOffsetAppliedMm}`);
    }
    if (finalEvt.bodyDeductedMm) {
      offsetDetails.push(`单次扣机身-${finalEvt.bodyDeductedMm}`);
    }
    if (finalEvt.calibrationOffsetMm) {
      const s =
        finalEvt.calibrationOffsetMm > 0
          ? `+${finalEvt.calibrationOffsetMm}`
          : `${finalEvt.calibrationOffsetMm}`;
      offsetDetails.push(`校准${s}`);
    }
    const suffix = offsetDetails.length > 0 ? ` [${offsetDetails.join(', ')}]` : '';
    const isMinMax = finalEvt.minMm !== undefined && finalEvt.maxMm !== undefined;
    const tag = isMinMax ? `${finalEvt.protocol}/MinMax` : finalEvt.protocol;
    const msg = isMinMax
      ? `[${tag}] 主:${finalEvt.mm} (最小:${finalEvt.minMm} / 最大:${finalEvt.maxMm})${suffix}`
      : `[${tag}] ${finalEvt.mm} mm (原${finalEvt.rawMm ?? finalEvt.mm}mm)${suffix}`;
    this.pushLog('RX', msg, finalEvt.rawHex);
    this.measurementListeners.forEach((cb) => cb(finalEvt));
    this.emitState();
  }

  /** 内置模拟器：发送模拟 Min/Max 连续测距帧（用于无真机调试） */
  simulateMinMaxMeasurement(baseMm?: number): BleMeasurementEvent {
    const calOffset =
      this.activeDriver === 'ildm'
        ? this.ildmCalibrationOffsetMm
        : this.calibrationOffsetMm;
    const base =
      typeof baseMm === 'number' && Number.isFinite(baseMm) && baseMm > 20
        ? Math.round(baseMm)
        : SIM_PRESETS_MM[Math.floor(Math.random() * SIM_PRESETS_MM.length)];
    const rawMin = Math.max(20, base - 8);
    const rawMax = base + 6;
    const minMm = Math.max(0, rawMin + calOffset);
    const maxMm = Math.max(0, rawMax + calOffset);
    const primaryMm = this.preferMinOnMinMaxFrame
      ? minMm
      : Math.max(0, base + calOffset);
    const evt: BleMeasurementEvent = {
      mm: primaryMm,
      meters: primaryMm / 1000,
      rawHex: 'SIM_MINMAX_0A',
      protocol: 'SIM',
      driver: this.activeDriver ?? undefined,
      timestamp: Date.now(),
      rawMm: this.preferMinOnMinMaxFrame ? rawMin : base,
      bodyOffsetAppliedMm: 0,
      calibrationOffsetMm: calOffset,
      frameType: 0x0a,
      minMm,
      maxMm,
    };
    this.dispatchMeasurement(evt);
    return evt;
  }

  /** 内置模拟器：发送模拟测距读数用于无真机调试 */
  simulateMeasurement(customMm?: number): BleMeasurementEvent {
    const calOffset =
      this.activeDriver === 'ildm'
        ? this.ildmCalibrationOffsetMm
        : this.calibrationOffsetMm;
    const rawMm =
      typeof customMm === 'number' && Number.isFinite(customMm) && customMm > 0
        ? Math.round(customMm)
        : SIM_PRESETS_MM[Math.floor(Math.random() * SIM_PRESETS_MM.length)];
    const finalMm = Math.max(0, rawMm + calOffset);
    const evt: BleMeasurementEvent = {
      mm: finalMm,
      meters: finalMm / 1000,
      rawHex: 'SIMULATED',
      protocol: 'SIM',
      driver: this.activeDriver ?? undefined,
      timestamp: Date.now(),
      rawMm,
      bodyOffsetAppliedMm: 0,
      calibrationOffsetMm: calOffset,
    };
    this.dispatchMeasurement(evt);
    return evt;
  }
}

export const boschBle = new BoschBleService();
