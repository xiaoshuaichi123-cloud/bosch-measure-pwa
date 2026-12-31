import type {
  BleConnectionState,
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

const REMEMBERED_DEVICE_KEY = 'bosch-last-ble-device-v1';
const LASER_ARMED_TIMEOUT_MS = 45000;
const SIM_PRESETS_MM = [685, 920, 1250, 1580, 1872, 2140, 2410, 2840, 3260, 3895];
const MAX_LOGS = 24;
const WATCHDOG_INTERVAL_MS = 6000;
const WATCHDOG_PROBE_MS = 12000;
const WATCHDOG_DROP_MS = 20000;
const BACKOFF_STEPS_MS = [2000, 3000, 5000, 8000];

export interface RememberedBleDevice {
  id: string;
  name: string;
  savedAt: number;
}

export function getRememberedDevice(): RememberedBleDevice | null {
  try {
    const raw = localStorage.getItem(REMEMBERED_DEVICE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RememberedBleDevice>;
    if (typeof parsed.id === 'string' && parsed.id) {
      return {
        id: parsed.id,
        name: typeof parsed.name === 'string' && parsed.name ? parsed.name : 'Bosch GLM',
        savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveRememberedDevice(device: BluetoothDevice): void {
  try {
    const rec: RememberedBleDevice = {
      id: device.id,
      name: device.name || 'Bosch GLM',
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
  deviceName: string;
  rememberedDevice: RememberedBleDevice | null;
  canReconnect: boolean;
  wasUnexpectedDisconnect: boolean;
  laserArmed: boolean;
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
  private characteristic: BluetoothRemoteGATTCharacteristic | null = null;
  private boundDisconnect = this.handleDisconnect.bind(this);
  private boundNotification = this.handleNotification.bind(this);
  private disconnectBoundDevice: BluetoothDevice | null = null;
  private advAbortController: AbortController | null = null;

  private connectionState: BleConnectionState = 'disconnected';
  private deviceName = '';
  private rememberedDevice: RememberedBleDevice | null = getRememberedDevice();
  private manualDisconnect = false;
  private wasUnexpectedDisconnect = false;
  private laserArmed = false;
  private laserTimeoutTimer: number | null = null;
  private measureResetTimer: number | null = null;
  private lastHeartbeatAt: number | null = null;
  private lastActivityAt = 0;
  private lastProbeSentAt = 0;
  private lastSyncTriggerSentAt = 0;
  private watchdogTimer: number | null = null;
  private lastMeasurement: BleMeasurementEvent | null = null;

  // 运行时可配置参数
  private autoSyncHex = DEFAULT_AUTO_SYNC_HEX;
  private remoteBodyOffsetMm = DEFAULT_BODY_OFFSET_MM;
  private calibrationOffsetMm = 0;
  private preferMinOnMinMaxFrame = true;

  // 完整帧去重（防止 indication 重传导致重复录入）
  private lastC055Hex = '';
  private lastC055Time = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private autoConnectInFlight = false;
  private logs: BleLogEntry[] = [];

  private stateListeners = new Set<Listener>();
  private measurementListeners = new Set<MeasurementListener>();
  private heartbeatListeners = new Set<HeartbeatListener>();
  private noticeListeners = new Set<NoticeListener>();

  isSupported(): boolean {
    return typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);
  }

  getSnapshot(): BoschBleSnapshot {
    return {
      connectionState: this.connectionState,
      deviceName: this.deviceName,
      rememberedDevice: this.rememberedDevice,
      canReconnect: Boolean(this.device || this.rememberedDevice),
      wasUnexpectedDisconnect: this.wasUnexpectedDisconnect,
      laserArmed: this.laserArmed,
      lastHeartbeatAt: this.lastHeartbeatAt,
      lastMeasurement: this.lastMeasurement,
      reconnectAttempt: this.reconnectAttempt,
      logs: [...this.logs],
    };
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
    this.stopAdvertisementWatch();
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
        this.emitState();
      }
    }, LASER_ARMED_TIMEOUT_MS);
  }

  private cancelAutoReconnect(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private stopAdvertisementWatch(): void {
    if (this.advAbortController) {
      try {
        this.advAbortController.abort();
      } catch {
        // 忽略
      }
      this.advAbortController = null;
    }
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer !== null) {
      window.clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private startWatchdog(): void {
    this.stopWatchdog();
    this.lastActivityAt = Date.now();
    this.lastProbeSentAt = 0;

    this.watchdogTimer = window.setInterval(() => {
      if (this.connectionState !== 'connected' || !this.characteristic) {
        this.stopWatchdog();
        return;
      }
      const now = Date.now();
      const idleMs = now - this.lastActivityAt;

      if (idleMs >= WATCHDOG_DROP_MS) {
        this.pushLog('ERR', `链路静默超过 ${Math.round(idleMs / 1000)}s，主动重连恢复`);
        this.stopWatchdog();
        if (this.device?.gatt?.connected) {
          this.device.gatt.disconnect();
        } else {
          this.handleDisconnect();
        }
        return;
      }

      if (idleMs >= WATCHDOG_PROBE_MS && now - this.lastProbeSentAt >= WATCHDOG_PROBE_MS) {
        this.lastProbeSentAt = now;
        void this.writeHex(this.autoSyncHex, '保活探测').catch(() => {
          this.pushLog('ERR', '保活探测写入失败，准备自动重连');
          if (this.device?.gatt?.connected) {
            this.device.gatt.disconnect();
          }
        });
      }
    }, WATCHDOG_INTERVAL_MS);
  }

  /** 启动时或切回前台时自动搜索并连接已授权设备（无需弹窗询问） */
  async tryAutoConnect(): Promise<boolean> {
    if (
      !this.isSupported() ||
      this.manualDisconnect ||
      this.autoConnectInFlight ||
      this.connectionState === 'connected' ||
      this.connectionState === 'connecting'
    ) {
      return this.connectionState === 'connected';
    }

    // 1. 若内存中已有设备对象，直接重连
    if (this.device) {
      this.autoConnectInFlight = true;
      try {
        this.connectionState = 'reconnecting';
        this.emitState();
        await this.attachAndConnectDevice(this.device);
        return true;
      } catch {
        this.connectionState = 'disconnected';
        this.emitState();
        this.startAdvertisementWatch(this.device);
        this.scheduleAutoReconnect();
        return false;
      } finally {
        this.autoConnectInFlight = false;
      }
    }

    // 2. 使用 Web Bluetooth 持久授权 API 获取之前已连接过的设备
    const getDevices = navigator.bluetooth?.getDevices;
    if (typeof getDevices !== 'function') {
      return false;
    }

    this.autoConnectInFlight = true;
    try {
      const devices = await getDevices.call(navigator.bluetooth);
      if (!devices || devices.length === 0) {
        return false;
      }

      // 优先匹配记住的设备 ID，其次选带 Bosch/GLM 名称的，最后选第一个
      const remembered = this.rememberedDevice ?? getRememberedDevice();
      const target =
        (remembered && devices.find((d) => d.id === remembered.id)) ||
        devices.find((d) => /bosch|glm/i.test(d.name || '')) ||
        devices[0];

      if (!target) return false;

      this.device = target;
      this.deviceName = target.name || remembered?.name || 'Bosch GLM';
      this.connectionState = 'reconnecting';
      this.pushLog('SYS', `自动发现已授权设备：${this.deviceName}，尝试免询问连接...`);
      this.emitState();

      try {
        await this.attachAndConnectDevice(target);
        return true;
      } catch {
        this.connectionState = 'disconnected';
        this.pushLog('SYS', `设备暂未响应，已开启后台监听（开机后将自动连接）`);
        this.emitState();
        this.startAdvertisementWatch(target);
        this.scheduleAutoReconnect();
        return false;
      }
    } catch (err) {
      const error = err as Error;
      this.pushLog('SYS', `自动连接跳过：${error.message}`);
      return false;
    } finally {
      this.autoConnectInFlight = false;
    }
  }

  private startAdvertisementWatch(device: BluetoothDevice): void {
    if (this.manualDisconnect || typeof device.watchAdvertisements !== 'function') {
      return;
    }
    this.stopAdvertisementWatch();
    const controller = new AbortController();
    this.advAbortController = controller;

    const onAdv = () => {
      if (this.manualDisconnect || this.connectionState === 'connected') {
        this.stopAdvertisementWatch();
        return;
      }
      this.stopAdvertisementWatch();
      this.pushLog('SYS', `检测到 ${device.name || 'Bosch GLM'} 广播上线，自动连接...`);
      void this.reconnect().catch(() => {
        // 若仍失败，交由退避重连继续
      });
    };

    device.addEventListener('advertisementreceived', onAdv, { once: true });
    void device.watchAdvertisements({ signal: controller.signal }).catch(() => {
      // 部分设备不支持广播监听，静默退回定时退避重连
      this.stopAdvertisementWatch();
    });
  }

  async connect(acceptAll = false, autoSyncHex?: string): Promise<void> {
    if (!this.isSupported() || !navigator.bluetooth) {
      const msg = '当前浏览器不支持 Web Bluetooth（请使用安卓 Chrome 并通过 HTTPS 访问）';
      this.pushLog('ERR', msg);
      throw new Error(msg);
    }

    if (autoSyncHex?.trim()) {
      this.autoSyncHex = autoSyncHex.trim();
    }

    this.cancelAutoReconnect();
    this.stopAdvertisementWatch();
    this.manualDisconnect = false;
    this.wasUnexpectedDisconnect = false;
    this.connectionState = 'connecting';
    this.emitState();

    try {
      const options: RequestDeviceOptions = acceptAll
        ? { acceptAllDevices: true, optionalServices: [BOSCH_SERVICE_UUID] }
        : {
            filters: [{ services: [BOSCH_SERVICE_UUID] }],
            optionalServices: [BOSCH_SERVICE_UUID],
          };

      this.pushLog(
        'SYS',
        acceptAll ? '扫描所有附近蓝牙设备...' : '按 Bosch 服务 UUID 扫描设备...'
      );
      const device = await navigator.bluetooth.requestDevice(options);
      await this.attachAndConnectDevice(device);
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

  private async attachAndConnectDevice(device: BluetoothDevice): Promise<void> {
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
    this.deviceName = device.name || this.rememberedDevice?.name || 'Bosch GLM';

    if (this.disconnectBoundDevice !== device) {
      device.addEventListener('gattserverdisconnected', this.boundDisconnect);
      this.disconnectBoundDevice = device;
    }

    if (!device.gatt) {
      throw new Error('所选设备不支持 GATT');
    }

    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(BOSCH_SERVICE_UUID);
    const char = await service.getCharacteristic(BOSCH_CHAR_UUID);

    try {
      char.removeEventListener('characteristicvaluechanged', this.boundNotification);
    } catch {
      // 忽略
    }

    this.characteristic = char;
    await char.startNotifications();
    char.addEventListener('characteristicvaluechanged', this.boundNotification);

    // 记住已成功连接的设备，下次打开免弹窗自动连接
    saveRememberedDevice(device);
    this.rememberedDevice = getRememberedDevice();

    this.stopAdvertisementWatch();
    this.cancelAutoReconnect();
    this.connectionState = 'connected';
    this.reconnectAttempt = 0;
    this.wasUnexpectedDisconnect = false;
    this.lastActivityAt = Date.now();
    this.pushLog('SYS', `已连接 ${this.deviceName} 并开启 Notify/Indicate`);

    // 激活自动同步推送（解锁实体测量键与 C0 56 远程按键帧）
    try {
      await this.writeHex(this.autoSyncHex, '自动同步握手 (Auto-Sync)');
    } catch (err) {
      const error = err as Error;
      this.pushLog('ERR', `Auto-Sync 握手发送失败: ${error.message}`);
    }
    this.startWatchdog();
    this.emitState();
  }

  async reconnect(): Promise<void> {
    if (!this.device) {
      const ok = await this.tryAutoConnect();
      if (!ok) {
        throw new Error('未找到可免询问重连的设备，请点击扫描连接一次');
      }
      return;
    }
    this.cancelAutoReconnect();
    this.manualDisconnect = false;
    this.connectionState = 'reconnecting';
    this.emitState();

    try {
      this.pushLog('SYS', `正在重连 ${this.deviceName || 'Bosch GLM'}...`);
      await this.attachAndConnectDevice(this.device);
    } catch (err) {
      const error = err as Error;
      this.connectionState = 'disconnected';
      this.wasUnexpectedDisconnect = true;
      this.pushLog('ERR', `重连失败: ${error.message}`);
      this.emitState();
      this.startAdvertisementWatch(this.device);
      this.scheduleAutoReconnect();
      throw err;
    }
  }

  disconnect(): void {
    this.cancelAutoReconnect();
    this.stopAdvertisementWatch();
    this.stopWatchdog();
    this.manualDisconnect = true;
    this.wasUnexpectedDisconnect = false;
    this.reconnectAttempt = 0;
    this.clearLaserArmed(false);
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
    if (this.characteristic) {
      try {
        this.characteristic.removeEventListener(
          'characteristicvaluechanged',
          this.boundNotification
        );
      } catch {
        // 忽略
      }
      this.characteristic = null;
    }
  }

  private handleDisconnect(): void {
    this.cleanupChar();
    this.stopWatchdog();
    this.clearLaserArmed(false);
    this.connectionState = 'disconnected';

    if (this.manualDisconnect) {
      this.wasUnexpectedDisconnect = false;
      this.emitState();
      return;
    }

    this.wasUnexpectedDisconnect = true;
    this.pushLog('SYS', '设备已休眠或意外断开，正在自动尝试重连...');
    this.emitState();
    if (this.device) {
      this.startAdvertisementWatch(this.device);
    }
    this.scheduleAutoReconnect();
  }

  private scheduleAutoReconnect(): void {
    if (!this.device || this.manualDisconnect) {
      return;
    }
    this.cancelAutoReconnect();
    const delay =
      BACKOFF_STEPS_MS[Math.min(this.reconnectAttempt, BACKOFF_STEPS_MS.length - 1)];

    this.reconnectTimer = window.setTimeout(async () => {
      if (this.manualDisconnect || !this.device || this.connectionState === 'connected') {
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
    }, delay);
  }

  async writeHex(hexStr: string, label = '指令'): Promise<void> {
    if (!this.characteristic || this.connectionState !== 'connected') {
      throw new Error('蓝牙未连接');
    }
    const bytes = hexToBytes(hexStr);
    const formatted = bytesToHex(bytes);
    const ch = this.characteristic;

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

  /** 推荐方式：发送 C0 56 01 00 1E 模拟实体测量键（发哔声、亮激光、屏显、按机身基准推送 C0 55） */
  async triggerSyncButton(hexStr = DEFAULT_REMOTE_SYNC_HEX): Promise<'aimed' | 'measuring'> {
    this.lastSyncTriggerSentAt = Date.now();
    const wasArmed = this.laserArmed;
    await this.writeHex(
      hexStr,
      wasArmed ? '模拟测量键(测距出数)' : '模拟测量键(开激光瞄准)'
    );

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
    }, 2500);
    return 'measuring';
  }

  async turnLaserOn(hexStr = DEFAULT_LASER_ON_HEX): Promise<void> {
    await this.writeHex(hexStr, '开启激光瞄准');
    this.clearLaserArmed(false);
    this.laserArmed = true;
    this.armLaserTimeout();
    this.emitState();
  }

  async turnLaserOff(hexStr = DEFAULT_LASER_OFF_HEX): Promise<void> {
    try {
      if (this.characteristic && this.connectionState === 'connected') {
        await this.writeHex(hexStr, '关闭激光');
      }
    } catch (err) {
      const error = err as Error;
      this.pushLog('ERR', `关闭激光指令失败: ${error.message}`);
    } finally {
      this.clearLaserArmed(true);
    }
  }

  async triggerRemoteMeasure(hexStr = DEFAULT_REMOTE_TRIGGER_HEX): Promise<void> {
    try {
      await this.writeHex(hexStr, '远程单次测距(兼容)');
    } finally {
      this.clearLaserArmed(true);
    }
  }

  private handleNotification(event: Event): void {
    const target = event.target as BluetoothRemoteGATTCharacteristic | null;
    const dv = target?.value;
    if (!dv) return;

    const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    const hex = bytesToHex(bytes);
    const now = Date.now();
    this.lastActivityAt = now;

    // 1. 静默过滤心跳帧（如 C0 11 00 3A），仅用于刷新在线呼吸灯与看门狗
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
          timestamp: now,
          rawMm,
          bodyOffsetAppliedMm: bodyOffset,
          calibrationOffsetMm: this.calibrationOffsetMm,
        });
      } else {
        this.pushLog('RX', `收到 00 04 帧但距离越界: ${rawMeters}`, hex);
      }
      return;
    }

    this.pushLog('RX', `收到未识别帧 (${bytes.length}B)`, hex);
  }

  private dispatchMeasurement(evt: BleMeasurementEvent): void {
    this.clearLaserArmed(false);
    this.lastMeasurement = evt;
    const offsetDetails: string[] = [];
    if (evt.bodyOffsetAppliedMm) {
      offsetDetails.push(`机身+${evt.bodyOffsetAppliedMm}`);
    }
    if (evt.calibrationOffsetMm) {
      const s = evt.calibrationOffsetMm > 0 ? `+${evt.calibrationOffsetMm}` : `${evt.calibrationOffsetMm}`;
      offsetDetails.push(`校准${s}`);
    }
    const suffix = offsetDetails.length > 0 ? ` [${offsetDetails.join(', ')}]` : '';
    const isMinMax = evt.minMm !== undefined && evt.maxMm !== undefined;
    const tag = isMinMax ? `${evt.protocol}/MinMax` : evt.protocol;
    const msg = isMinMax
      ? `[${tag}] 主:${evt.mm} (最小:${evt.minMm} / 最大:${evt.maxMm})${suffix}`
      : `[${tag}] ${evt.mm} mm (原${evt.rawMm ?? evt.mm}mm)${suffix}`;
    this.pushLog('RX', msg, evt.rawHex);
    this.measurementListeners.forEach((cb) => cb(evt));
    this.emitState();
  }

  /** 内置模拟器：发送模拟 Min/Max 连续测距帧（用于无真机调试） */
  simulateMinMaxMeasurement(baseMm?: number): BleMeasurementEvent {
    const base =
      typeof baseMm === 'number' && Number.isFinite(baseMm) && baseMm > 20
        ? Math.round(baseMm)
        : SIM_PRESETS_MM[Math.floor(Math.random() * SIM_PRESETS_MM.length)];
    const rawMin = Math.max(20, base - 8);
    const rawMax = base + 6;
    const minMm = Math.max(0, rawMin + this.calibrationOffsetMm);
    const maxMm = Math.max(0, rawMax + this.calibrationOffsetMm);
    const primaryMm = this.preferMinOnMinMaxFrame
      ? minMm
      : Math.max(0, base + this.calibrationOffsetMm);
    const evt: BleMeasurementEvent = {
      mm: primaryMm,
      meters: primaryMm / 1000,
      rawHex: 'SIM_MINMAX_0A',
      protocol: 'SIM',
      timestamp: Date.now(),
      rawMm: this.preferMinOnMinMaxFrame ? rawMin : base,
      bodyOffsetAppliedMm: 0,
      calibrationOffsetMm: this.calibrationOffsetMm,
      frameType: 0x0a,
      minMm,
      maxMm,
    };
    this.dispatchMeasurement(evt);
    return evt;
  }

  /** 内置模拟器：发送模拟测距读数用于无真机调试 */
  simulateMeasurement(customMm?: number): BleMeasurementEvent {
    const rawMm =
      typeof customMm === 'number' && Number.isFinite(customMm) && customMm > 0
        ? Math.round(customMm)
        : SIM_PRESETS_MM[Math.floor(Math.random() * SIM_PRESETS_MM.length)];
    const finalMm = Math.max(0, rawMm + this.calibrationOffsetMm);
    const evt: BleMeasurementEvent = {
      mm: finalMm,
      meters: finalMm / 1000,
      rawHex: 'SIMULATED',
      protocol: 'SIM',
      timestamp: Date.now(),
      rawMm,
      bodyOffsetAppliedMm: 0,
      calibrationOffsetMm: this.calibrationOffsetMm,
    };
    this.dispatchMeasurement(evt);
    return evt;
  }
}

export const boschBle = new BoschBleService();
