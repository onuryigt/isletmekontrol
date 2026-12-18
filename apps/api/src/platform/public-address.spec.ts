import { lookup } from 'node:dns/promises';
import { publicAddress,validHostname } from './public-address';
jest.mock('node:dns/promises',()=>({lookup:jest.fn()}));
it.each(['127.0.0.1','[::1]','foo.local','service.internal','smtp.test:465','a@b.com','http://a.com','169.254.169.254'])('host reddi %s',h=>expect(validHostname(h)).toBe(false));
it.each(['127.0.0.1','169.254.169.254','10.1.2.3','192.168.0.1','::1','::ffff:127.0.0.1','fd00::1','fe80::1','64:ff9b::a00:1','168.63.129.16'])('karışık DNS yanıtı engellenir %s',async address=>{
  (lookup as jest.Mock).mockResolvedValueOnce([{address:'8.8.8.8',family:4},{address,family:address.includes(':')?6:4}]);
  await expect(publicAddress('mail.example.com')).rejects.toThrow();
});
it('sabit genel adres',async()=>{
  (lookup as jest.Mock).mockResolvedValueOnce([{address:'1.1.1.1',family:4}]);
  await expect(publicAddress('mail.example.com')).resolves.toEqual({address:'1.1.1.1',family:4});
});
