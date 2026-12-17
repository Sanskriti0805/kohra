import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';

const cell = (m) => Math.floor(m / 1000);
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;

// The road is cut into 1 km cells per direction, so finding everyone within 3 km
// behind a crash reads a handful of small partitions, never the whole table.
export function dynamoStore(TableName, room, db = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } })) {
  const tripKey = (trip) => ({ pk: `${room}#TRIP#${trip}`, sk: 'LATEST' });
  const cellKey = (v) => ({ pk: `${room}#CELL#${v.dir}#${cell(v.m)}`, sk: v.trip });
  const roadKey = (dir) => ({ pk: `${room}#ROAD#${dir}`, sk: 'INCIDENTS' });

  return {
    async getTrip(trip) {
      return (await db.send(new GetCommand({ TableName, Key: tripKey(trip), ConsistentRead: true }))).Item?.v ?? null;
    },
    async putVehicle(v, before) {
      const moved = before && (before.dir !== v.dir || cell(before.m) !== cell(v.m));
      await Promise.all([
        db.send(new PutCommand({ TableName, Item: { ...tripKey(v.trip), v, expiresAt: inAnHour() } })),
        db.send(new PutCommand({ TableName, Item: { ...cellKey(v), v, expiresAt: inAnHour() } })),
        moved && db.send(new DeleteCommand({ TableName, Key: cellKey(before) })),
      ]);
    },
    async vehiclesBetween(dir, a, b, since) {
      const cells = [];
      for (let c = cell(a); c <= cell(b); c++) cells.push(c);
      const found = await Promise.all(cells.map(async (c) => {
        const items = [];
        let ExclusiveStartKey;
        do {
          const page = await db.send(new QueryCommand({
            TableName, ExclusiveStartKey, ConsistentRead: true, KeyConditionExpression: 'pk = :pk',
            ExpressionAttributeValues: { ':pk': `${room}#CELL#${dir}#${c}` },
          }));
          items.push(...page.Items);
          ExclusiveStartKey = page.LastEvaluatedKey;
        } while (ExclusiveStartKey);
        return items.map((i) => i.v);
      }));
      return found.flat().filter((v) => v.conn && v.m >= a && v.m <= b && v.at >= since);
    },
    async removeConnection() { /* positions go stale after 15 seconds and expire on their own */ },
    async readIncidents(dir) {
      const { Item } = await db.send(new GetCommand({ TableName, Key: roadKey(dir), ConsistentRead: true }));
      return { version: Item?.version ?? 0, incidents: Item?.incidents ?? [] };
    },
    async writeIncidents(dir, version, incidents) {
      try {
        await db.send(new PutCommand({
          TableName,
          Item: { ...roadKey(dir), version: version + 1, incidents },
          ConditionExpression: version === 0 ? 'attribute_not_exists(pk)' : 'version = :v',
          ExpressionAttributeValues: version === 0 ? undefined : { ':v': version },
        }));
        return true;
      } catch (err) {
        if (err.name === 'ConditionalCheckFailedException') return false;
        throw err;
      }
    },
  };
}
