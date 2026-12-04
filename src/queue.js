import amqp from 'amqplib';
import { config } from './config.js';

export async function createQueueClient({
  url = config.rabbitmqUrl,
  queueName = config.rabbitmqQueue,
  retries = 20,
  delayMs = 1500,
} = {}) {
  let connection = null;
  let channel = null;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      connection = await amqp.connect(url);
      channel = await connection.createChannel();
      await channel.assertQueue(queueName, { durable: true });
      break;
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  return {
    queueName,

    async publishJob(payload) {
      const buffer = Buffer.from(JSON.stringify(payload), 'utf8');
      const ok = channel.sendToQueue(queueName, buffer, {
        persistent: true,
        contentType: 'application/json',
      });
      if (!ok) {
        await new Promise((resolve) => channel.once('drain', resolve));
      }
    },

    async consumeJobs(handler, { prefetch = config.workerPrefetch } = {}) {
      await channel.prefetch(prefetch);
      await channel.consume(
        queueName,
        async (msg) => {
          if (!msg) return;
          try {
            const payload = JSON.parse(msg.content.toString('utf8'));
            await handler(payload);
            channel.ack(msg);
          } catch (err) {
            console.error('[worker] unhandled consumer error:', err);
            channel.nack(msg, false, false);
          }
        },
        { noAck: false }
      );
    },

    async close() {
      try {
        if (channel) await channel.close();
      } finally {
        if (connection) await connection.close();
      }
    },
  };
}
