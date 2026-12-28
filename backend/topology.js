const components = [
  {
    id: 'frontend',
    name: 'Frontend',
    type: 'application'
  },
  {
    id: 'api-gateway',
    name: 'API Gateway',
    type: 'gateway'
  },
  {
    id: 'authentication-service',
    name: 'Authentication Service',
    type: 'microservice'
  },
  {
    id: 'order-service',
    name: 'Order Service',
    type: 'microservice'
  },
  {
    id: 'database-service',
    name: 'Database Service',
    type: 'database'
  },
  {
  id: 'network-link',
  name: 'Network Link',
  type: 'infrastructure'
},
{
    id: 'payment-service',
    name: 'Payment Service',
    type: 'external-service'
  }
];

const dependencies = [
  {
    dependent: 'frontend',
    dependency: 'api-gateway'
  },
  {
    dependent: 'api-gateway',
    dependency: 'authentication-service'
  },
  {
    dependent: 'api-gateway',
    dependency: 'network-link'
  },
  {
    dependent: 'authentication-service',
    dependency: 'order-service'
  },
  {
    dependent: 'order-service',
    dependency: 'database-service'
  },
  {
    dependent: 'order-service',
    dependency: 'payment-service'
  }
];

function getComponent(componentId) {
  return components.find((component) => component.id === componentId);
}

function getDirectDependencies(componentId) {
  return dependencies
    .filter((edge) => edge.dependent === componentId)
    .map((edge) => edge.dependency);
}

function getDirectDependents(componentId) {
  return dependencies
    .filter((edge) => edge.dependency === componentId)
    .map((edge) => edge.dependent);
}

function getAllDependents(componentId, visited = new Set()) {
  if (visited.has(componentId)) {
    return [];
  }

  visited.add(componentId);

  const directDependents = getDirectDependents(componentId);
  const allDependents = [...directDependents];

  for (const dependent of directDependents) {
    allDependents.push(...getAllDependents(dependent, visited));
  }

  return [...new Set(allDependents)];
}

module.exports = {
  components,
  dependencies,
  getComponent,
  getDirectDependencies,
  getDirectDependents,
  getAllDependents
};