import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { HomeCacheService } from './home-cache.service';
import { TransactionCacheService } from './transaction-cache.service';

describe('HomeCacheService', () => {
  it('coalesces requests, cancels delivery on identity loss and forgets the recovery marker', () => {
    const cache = TestBed.inject(HomeCacheService);
    const request = new Subject<number>();
    const load = jasmine.createSpy().and.returnValue(request);
    const received = jasmine.createSpy();
    cache.read('a',load).subscribe(received);
    cache.read('a',load).subscribe(received);
    expect(load).toHaveBeenCalledTimes(1);
    cache.recovered('owner');
    expect(cache.needsRecovery('owner')).toBeFalse();
    TestBed.inject(TransactionCacheService).clear();
    request.next(7);
    expect(received).not.toHaveBeenCalled();
    expect(cache.needsRecovery('owner')).toBeTrue();
    cache.read('a',() => of(8)).subscribe(received);
    expect(received).toHaveBeenCalledOnceWith(8);
  });
  it('never resurrects stale data after mutation or five minutes', fakeAsync(() => {
    const cache = TestBed.inject(HomeCacheService);
    const values:number[]=[];
    const read=(n:number)=>cache.read('a',() => of(n)).subscribe(x=>values.push(x));
    read(1); read(2);
    TestBed.inject(TransactionCacheService).invalidate(JSON.stringify(['user',null,'123']));
    read(3); tick(300_001); read(4);
    expect(values).toEqual([1,1,3,4]);
  }));
  it('distinguishes a new run from a repeat terminal response',()=>{
    const cache = TestBed.inject(HomeCacheService);
    expect(cache.changedSync('owner','old')).toBeFalse();
    expect(cache.changedSync('owner','old')).toBeFalse();
    expect(cache.changedSync('owner','new')).toBeTrue();
  });
});
