import { PrismaService } from '../src/db/prisma.service';
import { onCommit } from '../src/db/request-context';
import { createTestApp } from './helpers';

it('kapanış, ödeme sonrası veritabanı işi ve alt iş bitene kadar bağlantıyı korur', async () => {
  const app=await createTestApp();
  const db=app.get(PrismaService);
  const order:string[]=[];
  let resume!:()=>void;
  const wait = new Promise<void>(resolve=>{ resume=resolve; });
  await db.run({},async()=>{
    onCommit(async()=>{
      await wait;
      await db.run({},async tx=>{
        await tx.$queryRaw`SELECT 1`;
        order.push('payment');
        onCommit(async()=>{
          await new Promise(resolve=>setTimeout(resolve,25));
          await db.ping();
          order.push('drawer');
        });
      });
    });
  });
  const closing=app.close().then(()=>{order.push('closed')});
  setTimeout(resume,40);
  await closing;
  expect(order).toEqual(['payment','drawer','closed']);
});
