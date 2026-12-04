export interface ApiGatewayWsEvent {
  requestContext: {
    routeKey: '$connect' | '$disconnect' | '$default' | string;
    connectionId: string;
  };
  body?: string | null;
}

/**
 * AWS API Gateway WebSocket Lambda handler for horizontal serverless connection lifecycle.
 */
export async function handler(event: ApiGatewayWsEvent) {
  const { routeKey, connectionId } = event.requestContext;

  if (routeKey === '$connect') {
    console.log(JSON.stringify({ event: 'ws_connect', connectionId }));
    return { statusCode: 200, body: 'Connected' };
  }

  if (routeKey === '$disconnect') {
    console.log(JSON.stringify({ event: 'ws_disconnect', connectionId }));
    return { statusCode: 200, body: 'Disconnected' };
  }

  return {
    statusCode: 200,
    body: JSON.stringify({ ack: true, connectionId }),
  };
}
