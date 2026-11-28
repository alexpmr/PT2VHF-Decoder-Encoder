/** Log local de QSOs em IndexedDB (fica só no navegador do operador). */
import { validateQso, type Qso } from './qso';

const STORE = 'qsos';
const VERSION = 1;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export class QsoRepository {
  private constructor(private readonly db: IDBDatabase) {}

  static open(name = 'pt2vhf-log', factory: IDBFactory = indexedDB): Promise<QsoRepository> {
    return new Promise((resolve, reject) => {
      const r = factory.open(name, VERSION);
      r.onupgradeneeded = () => {
        const store = r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('datetimeUtc', 'datetimeUtc');
        store.createIndex('call', 'call');
      };
      r.onsuccess = () => resolve(new QsoRepository(r.result));
      r.onerror = () => reject(r.error);
    });
  }

  private store(mode: IDBTransactionMode): IDBObjectStore {
    return this.db.transaction(STORE, mode).objectStore(STORE);
  }

  async add(q: Qso): Promise<number> {
    const v = validateQso(q);
    delete v.id;
    return Number(await req(this.store('readwrite').add(v)));
  }

  async update(q: Qso): Promise<void> {
    if (q.id === undefined) throw new Error('QSO sem id');
    await req(this.store('readwrite').put(validateQso(q)));
  }

  async get(id: number): Promise<Qso | undefined> {
    return (await req(this.store('readonly').get(id))) as Qso | undefined;
  }

  async remove(id: number): Promise<void> {
    await req(this.store('readwrite').delete(id));
  }

  /** Todos os QSOs, do mais recente para o mais antigo. */
  async list(): Promise<Qso[]> {
    const all = (await req(this.store('readonly').index('datetimeUtc').getAll())) as Qso[];
    return all.reverse();
  }

  async clear(): Promise<void> {
    await req(this.store('readwrite').clear());
  }

  close(): void {
    this.db.close();
  }
}
