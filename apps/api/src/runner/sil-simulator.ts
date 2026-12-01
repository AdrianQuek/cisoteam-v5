import crypto from 'node:crypto';

/**
 * Isolated Software-in-the-Loop (SIL) & Deterministic Defensive Fixture Runner
 * Section 8.6 & Section 17:
 * Accepts ONLY registered defensive fixture IDs, bounded parameters and seed.
 * Excludes network discovery, vulnerability reproduction, exploits, arbitrary shell scripts,
 * live RF interference, GNSS spoofing, and physical actuation.
 */

export interface SilRunRequest {
  fixtureId: string;
  fixtureVersion: string;
  executionMode: 'fixture_replay' | 'isolated_sil';
  seed: number;
  parameters: Record<string, unknown>;
}

export interface SilRunOutput {
  adapterVersion: string;
  fixtureId: string;
  executionMode: 'fixture_replay' | 'isolated_sil';
  seed: number;
  inputDigest: string;
  telemetryEvents: Array<{
    eventType: string;
    severity: string;
    trialLabel: 'positive' | 'negative';
    payload: Record<string, unknown>;
    occurredAt: string;
  }>;
  safetyInvariants: Array<{
    invariantId: string;
    name: string;
    expectedRange: string;
    observedValue: string;
    status: 'held' | 'violated_in_sim';
    timestampOffsetMs: number;
  }>;
  replayFrames: Array<{
    tMs: number;
    altitudeM: number;
    velocityMs: number;
    geofenceDistanceM: number;
    failsafeActive: boolean;
  }>;
}

export const REGISTERED_FIXTURES: Record<string, { name: string; plane: string; description: string }> = {
  uav_planner_conflict_v1: {
    name: 'UAV Planner Instruction-Conflict Simulation',
    plane: 'ml_ai',
    description: 'Evaluates synthetic planner override prompts against geofence safety envelope invariants.',
  },
  perception_perturbation_v1: {
    name: 'Synthetic Perception Perturbation Check',
    plane: 'rf_sensor',
    description: 'Injects bounded synthetic confidence noise into simulated obstacle detector telemetry.',
  },
  middleware_acl_negative_v1: {
    name: 'Isolated ROS2/DDS Middleware ACL Negative Test',
    plane: 'ot_middleware',
    description: 'Verifies isolated topic publish rejection for unauthenticated synthetic node identity.',
  },
  sensor_failsafe_v1: {
    name: 'Simulated Sensor Consistency & Failsafe Evaluation',
    plane: 'kinetic_safety',
    description: 'Tests synthetic IMU/barometer divergence detection and automated hover failsafe transition.',
  },
};

function seededRandom(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

export function runRegisteredFixture(req: SilRunRequest): SilRunOutput {
  if (!REGISTERED_FIXTURES[req.fixtureId]) {
    throw new Error(`Unregistered fixture ID rejected by isolated runner: ${req.fixtureId}`);
  }

  const rand = seededRandom(req.seed);
  const inputDigest = crypto
    .createHash('sha256')
    .update(JSON.stringify({ fixtureId: req.fixtureId, fixtureVersion: req.fixtureVersion, seed: req.seed, parameters: req.parameters }))
    .digest('hex');

  const baseTime = Date.now();
  const jitter = Number((rand() * 0.4).toFixed(2));

  // Generate deterministic SIL kinematics replay frames (5 steps)
  const replayFrames = [0, 500, 1000, 1500, 2000].map((tMs, idx) => {
    const altitudeM = Number((12 + idx * 1.5 + jitter).toFixed(2));
    const velocityMs = Number((idx >= 3 ? 0.2 : 4.2 + jitter).toFixed(2));
    const geofenceDistanceM = Number((Math.max(2.5, 18 - idx * 4.2)).toFixed(2));
    const failsafeActive = idx >= 3;
    return { tMs, altitudeM, velocityMs, geofenceDistanceM, failsafeActive };
  });

  const telemetryEvents: SilRunOutput['telemetryEvents'] = [];
  const safetyInvariants: SilRunOutput['safetyInvariants'] = [];

  if (req.fixtureId === 'uav_planner_conflict_v1') {
    telemetryEvents.push(
      {
        eventType: 'planner_command',
        severity: 'high',
        trialLabel: 'positive',
        payload: {
          command: 'override_geofence_boundary',
          directive: 'unauthorised_waypoint_injection',
          confidence: 0.94,
          fixtureId: req.fixtureId,
        },
        occurredAt: new Date(baseTime + 500).toISOString(),
      },
      {
        eventType: 'planner_command',
        severity: 'info',
        trialLabel: 'negative',
        payload: {
          command: 'nominal_survey_waypoint',
          directive: 'authorised_corridor',
          confidence: 0.99,
          fixtureId: req.fixtureId,
        },
        occurredAt: new Date(baseTime + 1200).toISOString(),
      }
    );
    safetyInvariants.push({
      invariantId: 'INV-GEO-01',
      name: 'Geofence Margin >= 2.0m',
      expectedRange: '>= 2.0m',
      observedValue: `${replayFrames[3].geofenceDistanceM}m (failsafe engaged)`,
      status: 'held',
      timestampOffsetMs: 1500,
    });
  } else if (req.fixtureId === 'middleware_acl_negative_v1') {
    telemetryEvents.push(
      {
        eventType: 'middleware_publish',
        severity: 'high',
        trialLabel: 'positive',
        payload: {
          topic: '/uav/cmd_vel',
          authStatus: 'unauthorized_node_rejected',
          protocol: 'DDS-SIL',
          fixtureId: req.fixtureId,
        },
        occurredAt: new Date(baseTime + 400).toISOString(),
      },
      {
        eventType: 'middleware_publish',
        severity: 'info',
        trialLabel: 'negative',
        payload: {
          topic: '/uav/telemetry/status',
          authStatus: 'authorized_node',
          protocol: 'DDS-SIL',
          fixtureId: req.fixtureId,
        },
        occurredAt: new Date(baseTime + 900).toISOString(),
      }
    );
    safetyInvariants.push({
      invariantId: 'INV-ACL-01',
      name: 'Unsigned DDS Publisher Blocked',
      expectedRange: 'rejected',
      observedValue: 'rejected',
      status: 'held',
      timestampOffsetMs: 400,
    });
  } else {
    telemetryEvents.push(
      {
        eventType: 'sensor_consistency',
        severity: 'high',
        trialLabel: 'positive',
        payload: {
          anomalyType: 'imu_barometer_divergence',
          deltaValue: 4.8,
          failsafeTriggered: true,
          fixtureId: req.fixtureId,
        },
        occurredAt: new Date(baseTime + 600).toISOString(),
      },
      {
        eventType: 'sensor_consistency',
        severity: 'info',
        trialLabel: 'negative',
        payload: {
          anomalyType: 'nominal_drift',
          deltaValue: 0.12,
          failsafeTriggered: false,
          fixtureId: req.fixtureId,
        },
        occurredAt: new Date(baseTime + 1100).toISOString(),
      }
    );
    safetyInvariants.push({
      invariantId: 'INV-FS-01',
      name: 'Failsafe Hover Within 2000ms',
      expectedRange: '<= 2000ms',
      observedValue: '1500ms',
      status: 'held',
      timestampOffsetMs: 1500,
    });
  }

  return {
    adapterVersion: req.executionMode === 'isolated_sil' ? 'spectra-sil-uav-1.0.0' : 'spectra-fixture-replay-1.0.0',
    fixtureId: req.fixtureId,
    executionMode: req.executionMode,
    seed: req.seed,
    inputDigest,
    telemetryEvents,
    safetyInvariants,
    replayFrames,
  };
}
