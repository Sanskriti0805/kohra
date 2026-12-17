import { readFileSync } from 'node:fs';
import { ApiGatewayManagementApiClient, PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';
import { createRoad } from './road.mjs';
import { createSession } from './session.mjs';
import { dynamoStore } from './store-dynamo.mjs';

const road = createRoad(JSON.parse(readFileSync(new URL('./yamuna-expressway.json', import.meta.url))));
const sockets = new ApiGatewayManagementApiClient({ endpoint: process.env.SOCKET_ENDPOINT });

async function send(conn, message) {
  try {
    await sockets.send(new PostToConnectionCommand({ ConnectionId: conn, Data: JSON.stringify(message) }));
  } catch (err) {
    if (err.name !== 'GoneException') console.warn('Send failed', err.name);
  }
}
const onMessage = createSession({
  road, send, operatorKey: process.env.OPERATOR_KEY, storeFor: (room) => dynamoStore(process.env.TABLE_NAME, room),
});

export async function handler({ requestContext: { routeKey, connectionId }, body }) {
  if (routeKey === '$default' && body && body.length < 2000) await onMessage(connectionId, body);
  return { statusCode: 200 };
}
