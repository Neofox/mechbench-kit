export type Vec = [number, number, number]
export type Quat = [number, number, number, number] // xyzw
export type Pose = { position: Vec; rotation: Quat }
export type Shape = 'box' | 'sphere' | 'capsule' | 'cylinder' | 'wheel' | 'cam'
// Full bounding dimensions XYZ. Cylinders and capsules along local Y. Wheels along local Z.
export interface Part {
  id: string
  shape: Shape
  size: Vec
  position: Vec
  rotation?: Quat
  mass: number
  friction?: number
  /** XY support points in normalized local space. Mirrored about the origin and extruded along Z. */
  profile?: [number, number][]
  /** Extra sealed displacement in litres, limited to half the volume of a box. */
  flotation?: number
  /** Contact actuator on one face of a box. Local normal points toward the surface. */
  pad?: { id: string; mode: 'suction' | 'gripper'; normal: Vec; force: number }
  /** Physical wheel lugs. Diameter includes the tips. */
  tread?: { count: number; depth: number; width: number; phase?: number }
  color?: string
}
export interface JointLoad {
  /** Force in N. Peak over 1/15 s in telemetry, instantaneous in Result.fracture. */
  load: number
  /** Endurance limit in N. */
  capacity: number
  /** Accumulated fatigue fraction, 1 at rupture. */
  damage: number
}
export interface Joint {
  id: string
  type: 'fixed' | 'revolute' | 'prismatic'
  a: string
  b: string
  anchor: Vec
  axis?: Vec
  limits?: [number, number]
  motor?: boolean
  /** Load-bearing connection. Defaults to an alloy mount of unit section. */
  structure?: { material: 'polymer' | 'alloy' | 'composite'; section: number }
  /** Double-acting cylinder on a powered slider. Relative piston area and pressure time constant (s). */
  hydraulic?: { area: number; response: number }
  spring?: { stiffness: number; damping: number }
  drive?: { ratio: number; efficiency: number; cooling: number; regen?: number; reinforcement?: number }
}
/** A passive, tension-only cable between two assembly-space anchors. */
export interface Tendon {
  a: string
  b: string
  from: Vec
  to: Vec
  slack: number
  stiffness: number
  damping: number
}
/** Couple a shaft to a second shaft, or to the mean of two differential outputs. */
export interface Transmission {
  id: string
  input: string
  outputs: string[]
  /** Optional positive range for continuously variable gearing. */
  range?: [number, number]
  ratio: number
  torque: number
}
export interface Probe {
  id: string
  part: string
  direction: Vec
  range: number
  resolution?: number
  latency?: number
  interval?: number
}
export interface Creature {
  name: string
  color: string
  strategy: string
  parts: Part[]
  joints: Joint[]
  transmissions?: Transmission[]
  tendons?: Tendon[]
  probes?: Probe[]
  battery?: { capacity: number; power: number }
}
export interface Submission {
  creature: Creature
  controller: string
}
export interface Rules {
  version: string
  dt: number
  solverIterations: number
  controlEvery: number
  recordEvery: number
  duration: number
  stallSeconds: number
  maxMass: number
  maxParts: number
  maxMotors: number
  maxSize: Vec
  maxTorque: number
  maxPower: number
  maxBatteryPower: number
  maxEngineering: number
  maxProbes: number
  energy: number
  maxSpeed: number
  maxAngularSpeed: number
  maxSourceBytes: number
  memoryBytes: number
  interruptBudget: number
}
export type Sky = 'rain' | 'snow' | 'fog' | 'clear'
export interface Weather {
  sky: Sky
  intensity: number
  /** World wind velocity in m/s. */
  wind: Vec
  daylight: number
  /** Water surface relative to the center of mass in observations and frames. */
  waterLevel?: number
}
export interface Climate {
  zones: { start: number; end: number; sky: Sky; intensity: number; wind: number; phase: number }[]
  /** Road stations and absolute surface elevation, in meters. */
  water: { start: number; end: number; level: number }[]
}
export interface Soil {
  kind: 'sand' | 'snow' | 'mud'
  /** Maximum irreversible settlement in meters. */
  sink: number
  /** Time in seconds and actual settlement in meters. */
  history?: [number, number][]
}
export interface SurfaceSample {
  soil?: Soil['kind']
  /** Meters of water above the support. */
  waterDepth?: number
  height: number
  friction: number
  velocity: Vec
  /** Vertical opening from this floor to the underside of an overhead slab. */
  clearance?: number
  /** Maximum allowed gross mass on a load-rated deck. */
  capacityKg?: number
}
export interface Auxiliaries {
  pads?: Record<string, { engaged: boolean; force: number; power: number; point?: Vec }>
  gearbox?: Record<string, { ratio: number; clutch: number }>
}
export interface Observation extends Auxiliaries {
  weather?: Weather
  time: number
  dt: number
  orientation: Quat
  velocity: Vec
  angularVelocity: Vec
  joints: Record<
    string,
    {
      position: number
      velocity: number
      temperature?: number
      power?: number
      derating?: number
      effort?: number
      stress?: number
      damage?: number
      structure?: JointLoad
      pressure?: number
    }
  >
  contacts: string[]
  terrain: (number | null)[]
  gates: { offset: Vec; width: number }[]
  scan: (SurfaceSample | null)[][]
  direction: Vec
  track?: { angle: number; offset: number; ahead: number[] }
  probes?: Record<string, { distance: number; normal: Vec; velocity: Vec; friction: number } | null>
  energy: number
}
export type DriveCommand = { torque: number } | { velocity: number } | { target: number }
export type Commands = Record<
  string,
  | DriveCommand
  | { brake: number }
  | { clutch: number }
  | { ratio: number }
  | { pressure: number }
  | { grip: number }
>
export type CourseId =
  | 'training'
  | 'hills'
  | 'canyon'
  | 'mechanical'
  | 'gauntlet'
  | 'traverse'
  | 'precision'
  | 'frontier'
  | 'viaduct'
  | 'tempest'
export interface Obstacle extends Pose {
  soil?: Soil
  /** Center station on a road with stacked decks. */
  station?: number
  size: Vec
  kind:
    'ground' | 'rock' | 'platform' | 'beam' | 'step' | 'barrier' | 'ice' | 'grip' | 'bumper' | 'slider'
  friction?: number
  roof?: boolean
  capacity?: { kg: number; triggeredAt?: number }
  motion?: { axis: Vec; amplitude: number; period: number; phase?: number; cycle?: 'drop' | 'collapse' }
}
export type Region =
  | 'Sunset Strait'
  | 'Alpine Valley'
  | 'Abandoned Quarry'
  | 'Frozen Summit'
  | 'Industrial Complex'
  | 'Volcanic Canyon'
  | 'The Citadel'
export interface Sector {
  name: string
  region?: Region
  /** Alternate paths given left to right in the direction of travel. */
  choices?: [string, string]
  description: string
  start: number
  end: number
}
export interface RoadSpan {
  start: number
  end: number
  x: number
  z: number
  angle: number
  curvature: number
}
export type Condition = 'standard' | 'holdout' | 'disturbed'
export interface Course {
  climate?: Climate
  /** Stations of the two centerlines at the same horizontal point. */
  crossing?: { lower: number; upper: number }
  condition?: Condition
  disturbance?: { mass: number; torque: number; grip: number; at: number; lateral: number }
  route?: RoadSpan[]
  /** Distance along the road and elevation relative to the launch pad. */
  elevation?: [number, number][]
  id: CourseId
  name: string
  seed: number
  width: number
  length: number
  checkpoints: Vec[]
  gateWidths?: number[]
  sectors?: Sector[]
  obstacles: Obstacle[]
}
export interface Mechanics extends Auxiliaries {
  structure?: Record<string, JointLoad>
  motors: Record<
    string,
    {
      effort: number
      temperature: number
      power: number
      stress: number
      damage: number
      pressure?: number
    }
  >
  contacts: { part: string; point: Vec; force: Vec; slip: number }[]
  recovered: number
}
export interface Frame {
  weather?: Weather
  /** Current route position on stacked decks, including reversals. */
  station?: number
  mechanics?: Mechanics
  drivetrain?: { temperature: number; power: number; derating: number }
  t: number
  poses: Pose[]
  energy: number
  progress: number
  checkpoints: number
  speed: number
  contacts: string[]
}
export interface Result {
  fracture?: JointLoad & { joint: string }
  /** Gauntlet sector arrival and exit times at physics tick precision. */
  sectors?: { name: string; entered: number; exited?: number }[]
  progress: number
  checkpoints: number
  completed: boolean
  time: number
  energyUsed: number
  failure: string | null
}
export interface Replay {
  creature: Creature
  course: Course
  rules: Rules
  frames: Frame[]
  result: Result
}
export interface AgentMeta {
  note?: string
  model: string
  version: string
  harness: string
  effort?: string
  tokens?: number
  cost?: number
  developmentSeconds?: number
  attempts?: number
  budget: string
  reference: boolean
}
export interface Listing {
  controllerHash?: string
  condition?: Condition
  panel?: 'standard' | 'research' | 'viaduct' | 'tempest'
  recovery?: { incidents: number; recovered: number; first?: number }
  fabrication?: number
  id: string
  entry: string
  revision: number
  stage: 'training' | 'evaluation' | 'reference'
  name: string
  color: string
  strategy: string
  meta: AgentMeta
  course: CourseId
  seed: number
  rules: string
  result: Result
  replay: string
}
export interface Manifest {
  runs: Listing[]
}
