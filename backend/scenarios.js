function createSeededRandom(seed = 20261003) {
  let state = seed >>> 0;

  return function random() {
    state += 0x6d2b79f5;

    let value = state;

    value = Math.imul(
      value ^ (value >>> 15),
      value | 1
    );

    value ^= value + Math.imul(
      value ^ (value >>> 7),
      value | 61
    );

    return (
      ((value ^ (value >>> 14)) >>> 0) /
      4294967296
    );
  };
}

function randomBetween(random, min, max) {
  return min + random() * (max - min);
}

const DEFAULT_EXPERIMENT_SEED = 20261003;

const scenarios = [
  {
    id: 'CPU_GATEWAY_001',
    name: 'API Gateway CPU Saturation',
    rootCause: 'api-gateway',
    faultType: 'cpu_saturation',
    durationSeconds: 60,

    expectedPropagation: [
      'frontend'
    ],

    telemetry: [
      {
        service: 'api-gateway',
        type: 'metric',
        metric_name: 'cpu_usage',
        metric_value: 95,
        severity: 'critical',
        log_message: 'API Gateway CPU saturation detected',
        delaySeconds: 0
      },
      {
        service: 'api-gateway',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 700,
        severity: 'warning',
        log_message: 'API Gateway latency increased',
        delaySeconds: 5
      },
      {
        service: 'frontend',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 650,
        severity: 'warning',
        log_message: 'Frontend request latency increased',
        delaySeconds: 10
      }
    ]
  },

  {
    id: 'MEMORY_ORDER_001',
    name: 'Order Service Memory Pressure',
    rootCause: 'order-service',
    faultType: 'memory_pressure',
    durationSeconds: 60,

    expectedPropagation: [
      'authentication-service',
      'api-gateway',
      'frontend'
    ],

    telemetry: [
      {
        service: 'order-service',
        type: 'metric',
        metric_name: 'memory_usage',
        metric_value: 96,
        severity: 'critical',
        log_message: 'Order Service memory pressure detected',
        delaySeconds: 0
      },
      {
        service: 'order-service',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 650,
        severity: 'warning',
        log_message: 'Order Service response latency increased',
        delaySeconds: 5
      },
      {
        service: 'authentication-service',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 560,
        severity: 'warning',
        log_message: 'Authentication dependency latency increased',
        delaySeconds: 10
      },
      {
        service: 'api-gateway',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 700,
        severity: 'warning',
        log_message: 'API Gateway latency increased',
        delaySeconds: 15
      },
      {
        service: 'frontend',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 680,
        severity: 'warning',
        log_message: 'Frontend request timeout risk detected',
        delaySeconds: 20
      }
    ]
  },

  {
    id: 'DATABASE_CASCADE_001',
    name: 'Database Cascading Failure',
    rootCause: 'database-service',
    faultType: 'database_slowdown',
    durationSeconds: 90,

    expectedPropagation: [
      'order-service',
      'authentication-service',
      'api-gateway',
      'frontend'
    ],

    telemetry: [
      {
        service: 'database-service',
        type: 'event',
        metric_name: 'database_unavailable',
        metric_value: 1,
        severity: 'critical',
        log_message: 'Database connection refused',
        delaySeconds: 0
      },
      {
        service: 'database-service',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 900,
        severity: 'critical',
        log_message: 'Database query latency increased',
        delaySeconds: 0
      },
      {
        service: 'order-service',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 720,
        severity: 'warning',
        log_message: 'Order Service database request delayed',
        delaySeconds: 5
      },
      {
        service: 'authentication-service',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 620,
        severity: 'warning',
        log_message: 'Authentication request delayed by Order Service',
        delaySeconds: 10
      },
      {
        service: 'api-gateway',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 850,
        severity: 'critical',
        log_message: 'API Gateway requests timing out',
        delaySeconds: 15
      },
      {
        service: 'frontend',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 760,
        severity: 'critical',
        log_message: 'Frontend requests timing out',
        delaySeconds: 20
      }
    ]
  },

  {
    id: 'PACKET_LOSS_001',
    name: 'Network Packet Loss',
    rootCause: 'network-link',
    faultType: 'packet_loss',
    durationSeconds: 60,

    expectedPropagation: [
      'api-gateway',
      'frontend'
    ],

    telemetry: [
      {
        service: 'network-link',
        type: 'metric',
        metric_name: 'packet_loss',
        metric_value: 12,
        severity: 'critical',
        log_message: 'Packet loss detected on network link',
        delaySeconds: 0
      },
      {
        service: 'api-gateway',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 760,
        severity: 'warning',
        log_message: 'API Gateway network latency increased',
        delaySeconds: 8
      },
      {
        service: 'frontend',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 690,
        severity: 'warning',
        log_message: 'Frontend request latency increased',
        delaySeconds: 15
      }
    ]
  },

  {
    id: 'PAYMENT_CRASH_001',
    name: 'Payment Service Crash',
    rootCause: 'payment-service',
    faultType: 'service_crash',
    durationSeconds: 60,

    expectedPropagation: [
      'order-service'
    ],

    telemetry: [
      {
        service: 'payment-service',
        type: 'event',
        metric_name: 'service_crash',
        metric_value: 1,
        severity: 'critical',
        log_message: 'Payment Service stopped unexpectedly',
        delaySeconds: 0
      },
      {
        service: 'order-service',
        type: 'metric',
        metric_name: 'error_rate',
        metric_value: 30,
        severity: 'critical',
        log_message:
          'Order requests failing because Payment Service is unavailable',
        delaySeconds: 5
      }
    ]
  },

  {
    id: 'DATABASE_HIDDEN_CASCADE_001',
    name: 'Hidden Database Failure With Severe API Symptoms',
    rootCause: 'database-service',
    faultType: 'database_connection_exhaustion',
    durationSeconds: 90,

    defaultSeed: DEFAULT_EXPERIMENT_SEED,

    generatorProfile: {
      version: 'v1.1',

      backgroundNoiseProbability: 0.05,

      hiddenPropagationSettings: true,

      timingJitterSeconds: {
        'database-service': [-2, 6],
        'order-service': [0, 8],
        'authentication-service': [0, 10],
        'api-gateway': [0, 12],
        frontend: [0, 14]
      },

      severityMultiplierRange: {
        'database-service': [0.85, 1.1],
        'order-service': [0.85, 1.15],
        'authentication-service': [0.85, 1.2],
        'api-gateway': [0.8, 1.2],
        frontend: [0.8, 1.2]
      }
    },

    expectedPropagation: [
      'order-service',
      'authentication-service',
      'api-gateway',
      'frontend'
    ],

    telemetry: [
      {
        service: 'database-service',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 600,
        severity: 'warning',
        log_message:
          'Database connection pool nearing capacity',
        delaySeconds: 0
      },
      {
        service: 'order-service',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 650,
        severity: 'warning',
        log_message:
          'Order Service waiting for database connection',
        delaySeconds: 5
      },
      {
        service: 'authentication-service',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 710,
        severity: 'critical',
        log_message:
          'Authentication requests delayed by Order Service',
        delaySeconds: 10
      },
      {
        service: 'api-gateway',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 1500,
        severity: 'critical',
        log_message:
          'API Gateway timeout rate increased significantly',
        delaySeconds: 15
      },
      {
        service: 'frontend',
        type: 'metric',
        metric_name: 'latency_ms',
        metric_value: 1800,
        severity: 'critical',
        log_message:
          'Frontend checkout requests failing',
        delaySeconds: 20
      }
    ]
  },
  {
  id: 'DATABASE_SIMULTANEOUS_001',
  name: 'Near-Simultaneous Database Failure With Severe Frontend Symptoms',
  rootCause: 'database-service',
  faultType: 'database_connection_exhaustion',
  durationSeconds: 60,

  expectedPropagation: [
    'order-service',
    'authentication-service',
    'api-gateway',
    'frontend'
  ],

  telemetry: [
    {
      service: 'database-service',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 540,
      severity: 'warning',
      log_message: 'Database connection pool saturation detected',
      delaySeconds: 0
    },
    {
      service: 'order-service',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 700,
      severity: 'critical',
      log_message: 'Order Service waiting for database connections',
      delaySeconds: 0
    },
    {
      service: 'authentication-service',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 850,
      severity: 'critical',
      log_message: 'Authentication Service delayed by upstream dependency',
      delaySeconds: 0
    },
    {
      service: 'api-gateway',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 1400,
      severity: 'critical',
      log_message: 'API Gateway timeout rate increased',
      delaySeconds: 0
    },
    {
      service: 'frontend',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 1800,
      severity: 'critical',
      log_message: 'Frontend checkout requests failing',
      delaySeconds: 0
    }
  ]
},
{
  id: 'AUTH_CPU_CASCADE_001',
  name: 'Authentication Service CPU Saturation',
  rootCause: 'authentication-service',
  faultType: 'auth_cpu_saturation',
  durationSeconds: 60,

  expectedPropagation: [
    'api-gateway',
    'frontend'
  ],

  telemetry: [
    {
      service: 'authentication-service',
      type: 'metric',
      metric_name: 'cpu_usage',
      metric_value: 94,
      severity: 'critical',
      log_message: 'Authentication Service CPU saturation detected',
      delaySeconds: 0
    },
    {
      service: 'authentication-service',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 680,
      severity: 'critical',
      log_message: 'Authentication Service latency increased',
      delaySeconds: 4
    },
    {
      service: 'api-gateway',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 950,
      severity: 'critical',
      log_message: 'API Gateway requests delayed by Authentication Service',
      delaySeconds: 10
    },
    {
      service: 'frontend',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 1100,
      severity: 'critical',
      log_message: 'Frontend requests delayed by Authentication Service',
      delaySeconds: 15
    }
  ]
},
{
  id: 'FRONTEND_ERROR_ISOLATED_001',
  name: 'Frontend Isolated Error Spike',
  rootCause: 'frontend',
  faultType: 'frontend_error_spike',
  durationSeconds: 60,

  expectedPropagation: [],

  telemetry: [
    {
      service: 'frontend',
      type: 'metric',
      metric_name: 'error_rate',
      metric_value: 28,
      severity: 'critical',
      log_message: 'Frontend error rate spike detected',
      delaySeconds: 0
    },
    {
      service: 'frontend',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 720,
      severity: 'critical',
      log_message: 'Frontend latency increased during isolated error spike',
      delaySeconds: 4
    }
  ]
},
{
  id: 'PAYMENT_LATENCY_CASCADE_001',
  name: 'Payment Gateway Latency Cascade',
  rootCause: 'payment-service',
  faultType: 'payment_latency',
  durationSeconds: 60,

  expectedPropagation: [
    'order-service',
    'authentication-service',
    'api-gateway'
  ],

  telemetry: [
    {
      service: 'payment-service',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 850,
      severity: 'critical',
      log_message: 'Payment Service latency increased',
      delaySeconds: 0
    },
    {
      service: 'order-service',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 920,
      severity: 'critical',
      log_message: 'Order Service requests delayed by Payment Service',
      delaySeconds: 6
    },
    {
      service: 'authentication-service',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 780,
      severity: 'critical',
      log_message: 'Authentication requests delayed by Order Service',
      delaySeconds: 11
    },
    {
      service: 'api-gateway',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 1250,
      severity: 'critical',
      log_message: 'API Gateway requests delayed by Payment Service cascade',
      delaySeconds: 16
    }
  ]
},
{
  id: 'NETWORK_HIDDEN_LOSS_001',
  name: 'Hidden Network Packet Loss With Severe Frontend Lag',
  rootCause: 'network-link',
  faultType: 'hidden_network_packet_loss',
  durationSeconds: 60,

  defaultSeed: DEFAULT_EXPERIMENT_SEED,

  generatorProfile: {
    version: 'v1.1',
    backgroundNoiseProbability: 0.05,
    hiddenPropagationSettings: true,
    timingJitterSeconds: {
      'network-link': [-2, 6],
      'api-gateway': [0, 12],
      frontend: [0, 14]
    }
  },

  expectedPropagation: [
    'api-gateway',
    'frontend'
  ],

  telemetry: [
    {
      service: 'network-link',
      type: 'metric',
      metric_name: 'packet_loss',
      metric_value: 5.5,
      severity: 'critical',
      log_message: 'Hidden packet loss detected on network link',
      delaySeconds: 0
    },
    {
      service: 'api-gateway',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 1350,
      severity: 'critical',
      log_message: 'API Gateway latency increased by network packet loss',
      delaySeconds: 8
    },
    {
      service: 'frontend',
      type: 'metric',
      metric_name: 'latency_ms',
      metric_value: 1750,
      severity: 'critical',
      log_message: 'Frontend requests severely delayed by network packet loss',
      delaySeconds: 14
    }
  ]
},
{
  id: 'ORDER_ERROR_STORM_001',
  name: 'Order Service Error Rate Storm',
  rootCause: 'order-service',
  faultType: 'order_error_storm',
  durationSeconds: 60,

  expectedPropagation: [
    'authentication-service',
    'api-gateway',
    'frontend'
  ],

  telemetry: [
    {
      service: 'order-service',
      type: 'metric',
      metric_name: 'error_rate',
      metric_value: 25,
      severity: 'critical',
      log_message: 'Order Service error rate storm detected',
      delaySeconds: 0
    },
    {
      service: 'authentication-service',
      type: 'metric',
      metric_name: 'error_rate',
      metric_value: 18,
      severity: 'warning',
      log_message: 'Authentication Service errors increased by Order Service',
      delaySeconds: 5
    },
    {
      service: 'api-gateway',
      type: 'metric',
      metric_name: 'error_rate',
      metric_value: 22,
      severity: 'critical',
      log_message: 'API Gateway errors increased by Order Service',
      delaySeconds: 10
    },
    {
      service: 'frontend',
      type: 'metric',
      metric_name: 'error_rate',
      metric_value: 32,
      severity: 'critical',
      log_message: 'Frontend errors increased by Order Service',
      delaySeconds: 15
    }
  ]
}
];

function getScenario(scenarioId) {
  return scenarios.find(
    (scenario) => scenario.id === scenarioId
  );
}

function getScenarioExperimentConfig(
  scenarioId,
  seed = DEFAULT_EXPERIMENT_SEED
) {
  const scenario = getScenario(scenarioId);

  if (!scenario) {
    return null;
  }

  return {
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    seed: Number(seed),
    rootCause: scenario.rootCause,
    faultType: scenario.faultType,
    durationSeconds: scenario.durationSeconds,

    generatorVersion:
      scenario.generatorProfile?.version || 'v1.0',

    topologyVisibleToRca: true,

    hiddenGeneratorParameters: Boolean(
      scenario.generatorProfile?.hiddenPropagationSettings
    )
  };
}

module.exports = {
  scenarios,
  getScenario,
  createSeededRandom,
  randomBetween,
  DEFAULT_EXPERIMENT_SEED,
  getScenarioExperimentConfig
};