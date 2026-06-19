import {
  AlertTriangle,
  Home,
  Minus,
  PlugZap,
  Plus,
  Power,
  PowerOff,
  RefreshCcw,
  RotateCcw,
  Save,
  Square,
  Unplug,
  Usb
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArmScene } from './components/ArmScene';
import { useRobot } from './hooks/useRobot';
import {
  AXIS_IDS,
  DEFAULT_CALIBRATION,
  clampAxis,
  gripperIsOpen,
  gripperToggleAngle,
  type Angles,
  type AxisId,
  type AxisCalibration,
  type CalibrationProfile
} from './lib/types';

function iconLabel(label: string) {
  return <span className="button-label">{label}</span>;
}

export function App() {
  const {
    state,
    ports,
    telemetry,
    error,
    scanPorts,
    connect,
    disconnect,
    moveAngles,
    home,
    stop,
    detach,
    saveCalibration,
    markLimit
  } = useRobot();

  const [selectedPort, setSelectedPort] = useState('');
  const [selectedAxis, setSelectedAxis] = useState<AxisId>('base');
  const [draftAngles, setDraftAngles] = useState<Angles>(state.angles);
  const [calibrationDraft, setCalibrationDraft] = useState<CalibrationProfile>(state.calibration);
  const [busy, setBusy] = useState<string>();
  const [sweeping, setSweeping] = useState<{ axis: AxisId; direction: 'min' | 'max' }>();
  const sendTimer = useRef<number>();
  const sweepTimer = useRef<number>();

  useEffect(() => {
    void scanPorts();
  }, [scanPorts]);

  useEffect(() => {
    setDraftAngles(state.angles);
  }, [state.angles]);

  useEffect(() => {
    setCalibrationDraft(state.calibration);
  }, [state.calibration.updatedAt]);

  useEffect(() => {
    if (!selectedPort && ports.length > 0) {
      const likely = ports.find((port) => port.likelyArduino) || ports[0];
      setSelectedPort(likely.path);
    }
  }, [ports, selectedPort]);

  const scheduleSend = useCallback(
    (next: Angles, durationMs = 80) => {
      window.clearTimeout(sendTimer.current);
      sendTimer.current = window.setTimeout(() => {
        void moveAngles(next, durationMs);
      }, 35);
    },
    [moveAngles]
  );

  const updateAxis = useCallback(
    (axis: AxisId, value: number) => {
      setDraftAngles((current) => {
        const next = {
          ...current,
          [axis]: clampAxis(axis, value, state.calibration)
        };
        scheduleSend(next);
        return next;
      });
    },
    [scheduleSend, state.calibration]
  );

  const stopSweep = useCallback(() => {
    window.clearInterval(sweepTimer.current);
    setSweeping(undefined);
  }, []);

  useEffect(() => stopSweep, [stopSweep]);

  const startSweep = useCallback(
    (direction: 'min' | 'max') => {
      stopSweep();
      const axis = selectedAxis;
      const target = state.calibration.axes[axis][direction];
      const step = direction === 'min' ? -1 : 1;

      setSweeping({ axis, direction });
      sweepTimer.current = window.setInterval(() => {
        setDraftAngles((current) => {
          const value = clampAxis(axis, current[axis] + step, state.calibration);
          const done = direction === 'min' ? value <= target : value >= target;
          const next = {
            ...current,
            [axis]: done ? target : value
          };

          scheduleSend(next, 180);
          if (done) window.setTimeout(stopSweep, 0);
          return next;
        });
      }, 70);
    },
    [scheduleSend, selectedAxis, state.calibration, stopSweep]
  );

  const runBusy = async (label: string, task: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await task();
    } finally {
      setBusy(undefined);
    }
  };

  const selectedCalibration = state.calibration.axes[selectedAxis];
  const selectedDraft = calibrationDraft.axes[selectedAxis];
  const selectedRangeInvalid = Math.abs(selectedCalibration.max - selectedCalibration.min) < 2;
  const sliderMin = selectedRangeInvalid ? DEFAULT_CALIBRATION.axes[selectedAxis].min : selectedCalibration.min;
  const sliderMax = selectedRangeInvalid ? DEFAULT_CALIBRATION.axes[selectedAxis].max : selectedCalibration.max;
  const gripperSelected = selectedAxis === 'gripper';
  const selectedGripperOpen = gripperIsOpen(draftAngles.gripper, state.calibration);
  const firmwareLabel = state.firmware
    ? `${state.firmware.name} ${state.firmware.version}`
    : state.connected
      ? 'Firmware não identificado'
      : 'Sem conexão';

  const updateCalibrationAxis = (axis: AxisId, patch: Partial<AxisCalibration>) => {
    setCalibrationDraft((current) => ({
      ...current,
      axes: {
        ...current.axes,
        [axis]: {
          ...current.axes[axis],
          ...patch
        }
      }
    }));
  };

  const resetAxisCalibration = async (axis: AxisId) => {
    const defaults = DEFAULT_CALIBRATION.axes[axis];
    const next = {
      ...calibrationDraft,
      axes: {
        ...calibrationDraft.axes,
        [axis]: {
          ...calibrationDraft.axes[axis],
          min: defaults.min,
          max: defaults.max,
          home: defaults.home,
          trim: 0
        }
      }
    };

    setCalibrationDraft(next);
    await saveCalibration(next);
    await moveAngles({ [axis]: defaults.home }, 120);
  };

  const toggleGripper = () => {
    updateAxis('gripper', gripperToggleAngle(draftAngles.gripper, state.calibration));
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <PlugZap size={22} />
          </div>
          <div>
            <h1>IHM-MeArm</h1>
            <p>{firmwareLabel}</p>
          </div>
        </div>
        <div className={state.connected ? 'status-pill online' : state.connecting ? 'status-pill pending' : 'status-pill'}>
          <span />
          {state.connected ? 'Conectado' : state.connecting ? 'Conectando' : 'Offline'}
        </div>
      </header>

      <aside className="side-panel left-panel">
        <section className="panel-section">
          <div className="section-title">
            <Usb size={17} />
            <h2>USB</h2>
          </div>

          <label className="field-label" htmlFor="port">
            Porta
          </label>
          <select id="port" value={selectedPort} onChange={(event) => setSelectedPort(event.target.value)}>
            <option value="">Detectar automaticamente</option>
            {ports.map((port) => (
              <option key={port.path} value={port.path}>
                {port.path}
                {port.likelyArduino ? ' - Arduino' : ''}
              </option>
            ))}
          </select>

          <div className="button-grid">
            <button type="button" className="secondary-button" onClick={() => void scanPorts()} disabled={busy === 'scan'}>
              <RefreshCcw size={16} />
              {iconLabel('Detectar')}
            </button>
            {state.connected ? (
              <button type="button" className="secondary-button" onClick={() => void runBusy('disconnect', disconnect)}>
                <PowerOff size={16} />
                {iconLabel('Desconectar')}
              </button>
            ) : (
              <button type="button" className="primary-button" onClick={() => void runBusy('connect', () => connect(selectedPort))}>
                <Power size={16} />
                {iconLabel('Conectar')}
              </button>
            )}
          </div>
        </section>

        <section className="panel-section action-stack">
          <button type="button" className="danger-button" onClick={() => void runBusy('stop', async () => {
            stopSweep();
            await stop();
          })}>
            <Square size={16} />
            {iconLabel('Parar')}
          </button>
          <button type="button" className="secondary-button" onClick={() => void runBusy('home', home)}>
            <Home size={16} />
            {iconLabel('Home')}
          </button>
          <button type="button" className="secondary-button" onClick={() => void runBusy('detach', () => detach())}>
            <Unplug size={16} />
            {iconLabel('Soltar servos')}
          </button>
        </section>

        <section className="panel-section">
          <div className="section-title">
            <AlertTriangle size={17} />
            <h2>Status</h2>
          </div>
          <p className="status-text">{error || state.lastMessage || 'Pronto'}</p>
          <div className="telemetry-list">
            {telemetry.length === 0 ? (
              <span>Nenhum pacote recebido</span>
            ) : (
              telemetry.slice(0, 6).map((line, index) => <code key={`${line}-${index}`}>{line}</code>)
            )}
          </div>
        </section>
      </aside>

      <main className="scene-area">
        <ArmScene
          angles={draftAngles}
          calibration={state.calibration}
          selectedAxis={selectedAxis}
          onSelectAxis={setSelectedAxis}
          onChangeAxis={updateAxis}
        />
      </main>

      <aside className="side-panel right-panel">
        <section className="panel-section axis-control">
          <div className="section-title">
            <RotateCcw size={17} />
            <h2>{selectedCalibration.label}</h2>
          </div>

          <div className="angle-readout">
            <strong>{gripperSelected ? (selectedGripperOpen ? 'Aberta' : 'Fechada') : `${draftAngles[selectedAxis]}°`}</strong>
            <span>
              {gripperSelected ? `${draftAngles.gripper}°` : `${sliderMin}° - ${sliderMax}°`}
            </span>
          </div>
          {selectedRangeInvalid && (
            <p className="inline-warning">Limite travado. Resete este eixo antes de mover.</p>
          )}

          {gripperSelected ? (
            <button type="button" className="primary-button full-width" onClick={toggleGripper}>
              {selectedGripperOpen ? 'Fechar garra' : 'Abrir garra'}
            </button>
          ) : (
            <>
              <input
                className="angle-slider"
                type="range"
                min={sliderMin}
                max={sliderMax}
                value={draftAngles[selectedAxis]}
                onChange={(event) => updateAxis(selectedAxis, Number(event.target.value))}
              />

              <div className="nudge-row">
                {[-5, -1, 1, 5].map((delta) => (
                  <button key={delta} type="button" className="icon-button" onClick={() => updateAxis(selectedAxis, draftAngles[selectedAxis] + delta)}>
                    {delta < 0 ? <Minus size={15} /> : <Plus size={15} />}
                    <span>{Math.abs(delta)}°</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>

        <section className="panel-section">
          <div className="section-title">
            <Save size={17} />
            <h2>Calibração</h2>
          </div>

          <div className="calibration-actions">
            <button type="button" className="secondary-button" onClick={() => void runBusy('mark-min', () => markLimit(selectedAxis, 'min', draftAngles[selectedAxis]))}>
              Marcar mínimo
            </button>
            <button type="button" className="secondary-button" onClick={() => void runBusy('mark-max', () => markLimit(selectedAxis, 'max', draftAngles[selectedAxis]))}>
              Marcar máximo
            </button>
          </div>
          <button type="button" className="secondary-button full-width" onClick={() => void runBusy('reset-axis', () => resetAxisCalibration(selectedAxis))}>
            Resetar eixo
          </button>

          <div className="calibration-actions">
            <button
              type="button"
              className={sweeping?.axis === selectedAxis && sweeping.direction === 'min' ? 'danger-button' : 'secondary-button'}
              onClick={() => (sweeping ? stopSweep() : startSweep('min'))}
            >
              Varrer mínimo
            </button>
            <button
              type="button"
              className={sweeping?.axis === selectedAxis && sweeping.direction === 'max' ? 'danger-button' : 'secondary-button'}
              onClick={() => (sweeping ? stopSweep() : startSweep('max'))}
            >
              Varrer máximo
            </button>
          </div>
        </section>

        <section className="panel-section">
          <div className="section-title">
            <Save size={17} />
            <h2>Pinos</h2>
          </div>

          <div className="pin-table">
            {AXIS_IDS.map((axis) => {
              const item = calibrationDraft.axes[axis];
              return (
                <div className="pin-row" key={axis}>
                  <span>{item.label}</span>
                  <input
                    type="number"
                    min={2}
                    max={13}
                    value={item.pin}
                    onChange={(event) => updateCalibrationAxis(axis, { pin: Number(event.target.value) })}
                    aria-label={`Pino ${item.label}`}
                  />
                  <label>
                    <input
                      type="checkbox"
                      checked={item.inverted}
                      onChange={(event) => updateCalibrationAxis(axis, { inverted: event.target.checked })}
                    />
                    Inv.
                  </label>
                  <input
                    type="number"
                    min={-45}
                    max={45}
                    value={item.trim}
                    onChange={(event) => updateCalibrationAxis(axis, { trim: Number(event.target.value) })}
                    aria-label={`Trim ${item.label}`}
                  />
                </div>
              );
            })}
          </div>

          <div className="limit-editor">
            <label>
              Min
              <input
                type="number"
                min={0}
                max={180}
                value={selectedDraft.min}
                onChange={(event) => updateCalibrationAxis(selectedAxis, { min: Number(event.target.value) })}
              />
            </label>
            <label>
              Home
              <input
                type="number"
                min={0}
                max={180}
                value={selectedDraft.home}
                onChange={(event) => updateCalibrationAxis(selectedAxis, { home: Number(event.target.value) })}
              />
            </label>
            <label>
              Max
              <input
                type="number"
                min={0}
                max={180}
                value={selectedDraft.max}
                onChange={(event) => updateCalibrationAxis(selectedAxis, { max: Number(event.target.value) })}
              />
            </label>
          </div>

          <button type="button" className="primary-button full-width" onClick={() => void runBusy('save-calibration', () => saveCalibration(calibrationDraft))}>
            <Save size={16} />
            {iconLabel('Salvar calibração')}
          </button>
        </section>
      </aside>
    </div>
  );
}
