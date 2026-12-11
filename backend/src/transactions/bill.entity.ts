import { Entity, Column, PrimaryGeneratedColumn, ManyToOne, OneToMany } from 'typeorm';
import { User } from '../users/user.entity';
import { Source } from './source.entity';

@Entity()
export class Bill {

  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  billName: string;

  /** Explicit owner-provided context; names never imply business/private purpose. */
  @Column({ type: 'varchar', length: 16, default: 'unknown' })
  usageType: 'business' | 'home' | 'mixed' | 'unknown';

  @Column()
  userId: string;

  @Column()
  businessNumber: string;

  @OneToMany(type => Source, source => source.bill)
  sources: Source[];

  @ManyToOne(() => User, (user) => user.bills)
  user: User;

}
