import { Grid, Html, OrbitControls } from '@react-three/drei';
import { Canvas, ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import * as THREE from 'three';
import { AXIS_IDS, clampAxis, gripperToggleAngle, type Angles, type AxisId, type CalibrationProfile } from '../lib/types';

type ArmSceneProps = {
  angles: Angles;
  calibration: CalibrationProfile;
  selectedAxis: AxisId;
  onSelectAxis: (axis: AxisId) => void;
  onChangeAxis: (axis: AxisId, angle: number) => void;
};

type ArmModelProps = ArmSceneProps & {
  onHandleHoverChange: (axis: AxisId, active: boolean) => void;
  onHandleDragChange: (axis: AxisId, active: boolean) => void;
};

const metal = new THREE.MeshStandardMaterial({ color: '#56616b', roughness: 0.48, metalness: 0.28 });
const wood = new THREE.MeshStandardMaterial({ color: '#c89b63', roughness: 0.72, metalness: 0.04 });
const darkEdge = new THREE.MeshStandardMaterial({ color: '#2b2520', roughness: 0.65 });
const accent = new THREE.MeshStandardMaterial({ color: '#22b8a0', roughness: 0.38, emissive: '#06332e' });
const selected = new THREE.MeshStandardMaterial({ color: '#e15a3f', roughness: 0.36, emissive: '#421108' });
const rubber = new THREE.MeshStandardMaterial({ color: '#23282b', roughness: 0.83 });

function radians(value: number): number {
  return THREE.MathUtils.degToRad(value);
}

function relativeAngle(axis: AxisId, angles: Angles, calibration: CalibrationProfile): number {
  return angles[axis] - calibration.axes[axis].home;
}

function Segment({ length, width = 0.18 }: { length: number; width?: number }) {
  return (
    <group>
      <mesh material={wood} position={[0, length / 2, -0.18]} castShadow receiveShadow>
        <boxGeometry args={[width, length, 0.16]} />
      </mesh>
      <mesh material={wood} position={[0, length / 2, 0.18]} castShadow receiveShadow>
        <boxGeometry args={[width, length, 0.16]} />
      </mesh>
      <mesh material={darkEdge} position={[0, length / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[width * 0.45, length * 0.92, 0.08]} />
      </mesh>
    </group>
  );
}

function ServoBlock({ position = [0, 0, 0] as [number, number, number] }) {
  return (
    <group position={position}>
      <mesh material={rubber} castShadow receiveShadow>
        <boxGeometry args={[0.46, 0.3, 0.36]} />
      </mesh>
      <mesh material={metal} position={[0, 0.02, 0.21]} castShadow>
        <cylinderGeometry args={[0.08, 0.08, 0.06, 24]} />
      </mesh>
    </group>
  );
}

type AxisDragProps = {
  axis: AxisId;
  angle: number;
  calibration: CalibrationProfile;
  onSelectAxis: (axis: AxisId) => void;
  onChangeAxis: (axis: AxisId, angle: number) => void;
  onHandleHoverChange: (axis: AxisId, active: boolean) => void;
  onHandleDragChange: (axis: AxisId, active: boolean) => void;
};

function dragDelta(axis: AxisId, dx: number, dy: number): number {
  if (axis === 'base') return dx * 0.42;
  return (-dy + dx * 0.28) * 0.36;
}

function jointRingRotation(axis: AxisId): [number, number, number] {
  return axis === 'base' ? [Math.PI / 2, 0, 0] : [0, 0, 0];
}

function useAxisDrag({
  axis,
  angle,
  onSelectAxis,
  onChangeAxis,
  onHandleHoverChange,
  onHandleDragChange,
  calibration
}: AxisDragProps) {
  const [dragging, setDragging] = useState(false);
  const drag = useRef({ x: 0, y: 0, angle: 0 });

  useEffect(() => {
    if (!dragging) return undefined;

    const move = (event: PointerEvent) => {
      const dx = event.clientX - drag.current.x;
      const dy = event.clientY - drag.current.y;
      onChangeAxis(axis, clampAxis(axis, drag.current.angle + dragDelta(axis, dx, dy), calibration));
    };

    const up = () => {
      document.body.style.cursor = '';
      setDragging(false);
      onHandleDragChange(axis, false);
    };

    document.body.style.cursor = 'grabbing';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });

    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
    };
  }, [axis, calibration, dragging, onChangeAxis, onHandleDragChange]);

  const down = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    event.nativeEvent.preventDefault();
    event.nativeEvent.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
    onSelectAxis(axis);

    if (axis === 'gripper') {
      onChangeAxis(axis, gripperToggleAngle(angle, calibration));
      return;
    }

    onHandleDragChange(axis, true);
    drag.current = {
      x: event.nativeEvent.clientX,
      y: event.nativeEvent.clientY,
      angle
    };
    setDragging(true);
  };

  const enter = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    document.body.style.cursor = axis === 'gripper' ? 'pointer' : 'grab';
    onHandleHoverChange(axis, true);
  };

  const leave = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    if (!dragging) document.body.style.cursor = '';
    onHandleHoverChange(axis, false);
  };

  return {
    dragging,
    dragProps: {
      onPointerDown: down,
      onPointerEnter: enter,
      onPointerLeave: leave
    }
  };
}

function useDomAxisDrag({
  axis,
  angle,
  onSelectAxis,
  onChangeAxis,
  onHandleHoverChange,
  onHandleDragChange,
  calibration
}: AxisDragProps) {
  const [dragging, setDragging] = useState(false);
  const drag = useRef({ x: 0, y: 0, angle: 0 });

  useEffect(() => {
    if (!dragging) return undefined;

    const move = (event: PointerEvent) => {
      const dx = event.clientX - drag.current.x;
      const dy = event.clientY - drag.current.y;
      onChangeAxis(axis, clampAxis(axis, drag.current.angle + dragDelta(axis, dx, dy), calibration));
    };

    const up = () => {
      document.body.style.cursor = '';
      setDragging(false);
      onHandleDragChange(axis, false);
    };

    document.body.style.cursor = 'grabbing';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });

    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
    };
  }, [axis, calibration, dragging, onChangeAxis, onHandleDragChange]);

  const down = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onSelectAxis(axis);
    onHandleHoverChange(axis, true);

    if (axis === 'gripper') {
      onChangeAxis(axis, gripperToggleAngle(angle, calibration));
      return;
    }

    onHandleDragChange(axis, true);
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      angle
    };
    setDragging(true);
  };

  const enter = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    document.body.style.cursor = axis === 'gripper' ? 'pointer' : 'grab';
    onHandleHoverChange(axis, true);
  };

  const leave = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!dragging) document.body.style.cursor = '';
    onHandleHoverChange(axis, false);
  };

  return {
    dragging,
    dragProps: {
      onPointerDown: down,
      onPointerEnter: enter,
      onPointerLeave: leave
    }
  };
}

function JointHandle({
  selectedAxis,
  position = [0, 0, 0],
  scale = 1,
  ...dragProps
}: AxisDragProps & {
  selectedAxis: AxisId;
  position?: [number, number, number];
  scale?: number;
}) {
  const { axis } = dragProps;
  const { dragging, dragProps: events } = useAxisDrag(dragProps);
  const isSelected = axis === selectedAxis;
  const ringRotation = jointRingRotation(axis);

  return (
    <group position={position} scale={scale} {...events}>
      <mesh material={isSelected || dragging ? selected : accent} castShadow>
        <sphereGeometry args={[0.2, 32, 32]} />
      </mesh>
      <mesh material={isSelected || dragging ? selected : metal} rotation={ringRotation}>
        <torusGeometry args={[0.33, 0.024, 12, 44]} />
      </mesh>
    </group>
  );
}

function DomJointHandle({
  selectedAxis,
  label,
  position = [0, 0, 0],
  ...dragProps
}: AxisDragProps & {
  selectedAxis: AxisId;
  label: string;
  position?: [number, number, number];
}) {
  const { axis } = dragProps;
  const { dragging, dragProps: events } = useDomAxisDrag(dragProps);
  const active = dragging || selectedAxis === axis;

  return (
    <Html position={position} center zIndexRange={[80, 0]} style={{ pointerEvents: 'auto' }}>
      <button
        type="button"
        className={active ? 'joint-dom-handle active' : 'joint-dom-handle'}
        aria-label={label}
        {...events}
      >
        <span className="joint-dom-dot" />
        <span className="joint-dom-label">{label}</span>
      </button>
    </Html>
  );
}

function Gripper({ open }: { open: number }) {
  const spread = THREE.MathUtils.mapLinear(open, 0, 1, 0.1, 0.38);

  return (
    <group position={[0, 0.45, 0]}>
      <mesh material={metal} castShadow receiveShadow>
        <boxGeometry args={[0.48, 0.16, 0.3]} />
      </mesh>
      <mesh material={wood} position={[-spread, 0.18, 0]} rotation={[0, 0, radians(-18)]} castShadow>
        <boxGeometry args={[0.1, 0.58, 0.12]} />
      </mesh>
      <mesh material={wood} position={[spread, 0.18, 0]} rotation={[0, 0, radians(18)]} castShadow>
        <boxGeometry args={[0.1, 0.58, 0.12]} />
      </mesh>
      <mesh material={darkEdge} position={[-spread - 0.05, 0.46, 0]} rotation={[0, 0, radians(-18)]} castShadow>
        <boxGeometry args={[0.08, 0.26, 0.1]} />
      </mesh>
      <mesh material={darkEdge} position={[spread + 0.05, 0.46, 0]} rotation={[0, 0, radians(18)]} castShadow>
        <boxGeometry args={[0.08, 0.26, 0.1]} />
      </mesh>
    </group>
  );
}

function ArmModel({
  angles,
  calibration,
  selectedAxis,
  onSelectAxis,
  onChangeAxis,
  onHandleHoverChange,
  onHandleDragChange
}: ArmModelProps) {
  const rotations = useMemo(
    () => ({
      base: radians(relativeAngle('base', angles, calibration)),
      shoulder: radians(-relativeAngle('shoulder', angles, calibration) * 0.9),
      elbow: radians(relativeAngle('elbow', angles, calibration) * 0.95),
      gripperOpen: THREE.MathUtils.clamp(
        (angles.gripper - calibration.axes.gripper.min) /
          Math.max(1, calibration.axes.gripper.max - calibration.axes.gripper.min),
        0,
        1
      )
    }),
    [angles, calibration]
  );

  return (
    <group position={[0, 0, 0]}>
      <mesh material={wood} position={[0, 0.04, 0]} receiveShadow castShadow>
        <boxGeometry args={[3.8, 0.08, 2.8]} />
      </mesh>
      <mesh material={metal} position={[0, 0.18, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.62, 0.72, 0.26, 48]} />
      </mesh>
      <JointHandle
        axis="base"
        angle={angles.base}
        selectedAxis={selectedAxis}
        onSelectAxis={onSelectAxis}
        onChangeAxis={onChangeAxis}
        onHandleHoverChange={onHandleHoverChange}
        onHandleDragChange={onHandleDragChange}
        calibration={calibration}
        position={[0, 0.42, 0]}
        scale={1.25}
      />
      <DomJointHandle
        axis="base"
        label={calibration.axes.base.label}
        angle={angles.base}
        selectedAxis={selectedAxis}
        onSelectAxis={onSelectAxis}
        onChangeAxis={onChangeAxis}
        onHandleHoverChange={onHandleHoverChange}
        onHandleDragChange={onHandleDragChange}
        calibration={calibration}
        position={[0, 0.9, 0]}
      />

      <group rotation={[0, rotations.base, 0]} position={[0, 0.42, 0]}>
        <ServoBlock position={[0, 0.12, -0.34]} />
        <group rotation={[0, 0, rotations.shoulder]} position={[0, 0.25, 0]}>
          <JointHandle
            axis="shoulder"
            angle={angles.shoulder}
            selectedAxis={selectedAxis}
            onSelectAxis={onSelectAxis}
            onChangeAxis={onChangeAxis}
            onHandleHoverChange={onHandleHoverChange}
            onHandleDragChange={onHandleDragChange}
            calibration={calibration}
          />
          <DomJointHandle
            axis="shoulder"
            label={calibration.axes.shoulder.label}
            angle={angles.shoulder}
            selectedAxis={selectedAxis}
            onSelectAxis={onSelectAxis}
            onChangeAxis={onChangeAxis}
            onHandleHoverChange={onHandleHoverChange}
            onHandleDragChange={onHandleDragChange}
            calibration={calibration}
            position={[0.55, 0.2, 0]}
          />
          <Segment length={2.05} />
          <ServoBlock position={[0, 0.85, -0.34]} />

          <group position={[0, 2.05, 0]} rotation={[0, 0, rotations.elbow]}>
            <JointHandle
              axis="elbow"
              angle={angles.elbow}
              selectedAxis={selectedAxis}
              onSelectAxis={onSelectAxis}
              onChangeAxis={onChangeAxis}
              onHandleHoverChange={onHandleHoverChange}
              onHandleDragChange={onHandleDragChange}
              calibration={calibration}
              scale={0.95}
            />
            <DomJointHandle
              axis="elbow"
              label={calibration.axes.elbow.label}
              angle={angles.elbow}
              selectedAxis={selectedAxis}
              onSelectAxis={onSelectAxis}
              onChangeAxis={onChangeAxis}
              onHandleHoverChange={onHandleHoverChange}
              onHandleDragChange={onHandleDragChange}
              calibration={calibration}
              position={[0.52, 0.12, 0]}
            />
            <Segment length={1.72} width={0.16} />
            <ServoBlock position={[0, 0.82, 0.34]} />

            <group position={[0, 1.72, 0]}>
              <JointHandle
                axis="gripper"
                angle={angles.gripper}
                selectedAxis={selectedAxis}
                onSelectAxis={onSelectAxis}
                onChangeAxis={onChangeAxis}
                onHandleHoverChange={onHandleHoverChange}
                onHandleDragChange={onHandleDragChange}
                calibration={calibration}
                scale={0.82}
              />
              <DomJointHandle
                axis="gripper"
                label={calibration.axes.gripper.label}
                angle={angles.gripper}
                selectedAxis={selectedAxis}
                onSelectAxis={onSelectAxis}
                onChangeAxis={onChangeAxis}
                onHandleHoverChange={onHandleHoverChange}
                onHandleDragChange={onHandleDragChange}
                calibration={calibration}
                position={[0.55, 0.5, 0]}
              />
              <Gripper open={rotations.gripperOpen} />
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}

export function ArmScene(props: ArmSceneProps) {
  const [hoveredAxis, setHoveredAxis] = useState<AxisId | null>(null);
  const [draggingAxis, setDraggingAxis] = useState<AxisId | null>(null);
  const cameraLocked = Boolean(hoveredAxis || draggingAxis);

  return (
    <div className={cameraLocked ? 'scene-shell manipulating' : 'scene-shell'}>
      <Canvas
        camera={{ position: [6.8, 5.1, 7.4], fov: 40 }}
        shadows
        gl={{ antialias: true, preserveDrawingBuffer: true }}
      >
        <color attach="background" args={['#f2efe6']} />
        <ambientLight intensity={0.7} />
        <directionalLight position={[2.5, 5.5, 3.5]} intensity={2.6} castShadow shadow-mapSize={[1024, 1024]} />
        <spotLight position={[-4, 4.6, -3]} angle={0.5} penumbra={0.7} intensity={0.9} />
        <ArmModel
          {...props}
          onHandleHoverChange={(axis, active) => {
            setHoveredAxis((current) => {
              if (active) return axis;
              return current === axis ? null : current;
            });
          }}
          onHandleDragChange={(axis, active) => {
            setDraggingAxis((current) => {
              if (active) return axis;
              return current === axis ? null : current;
            });
          }}
        />
        <Grid
          args={[8, 8]}
          position={[0, -0.005, 0]}
          cellColor="#b6afa3"
          sectionColor="#7f8a87"
          fadeDistance={9}
          fadeStrength={1.2}
        />
        <OrbitControls
          makeDefault
          enabled={!cameraLocked}
          enablePan
          enableDamping
          dampingFactor={0.08}
          target={[0, 1.35, 0]}
          minDistance={3.8}
          maxDistance={16}
        />
      </Canvas>
      <div className="scene-badge">
        {AXIS_IDS.map((axis) => (
          <button
            key={axis}
            className={props.selectedAxis === axis ? 'axis-chip active' : 'axis-chip'}
            onClick={() => props.onSelectAxis(axis)}
          >
            {props.calibration.axes[axis].label}
          </button>
        ))}
      </div>
    </div>
  );
}
