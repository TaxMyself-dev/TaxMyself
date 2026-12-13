import { Entity, Column, PrimaryGeneratedColumn, PrimaryColumn, Unique } from 'typeorm';

@Entity()
@Unique('uq_client_owner_business_name', ['userId', 'businessNumber', 'name'])

export class Clients {

    @PrimaryGeneratedColumn('increment')
    clientRowId: number;

    @Column({ type: 'varchar', length: 9, default: '', nullable: true })
    id: string | null;

    @Column({ type: 'varchar', length: 255 })
    userId: string;

    @Column({ type: 'varchar', length: 255 })
    businessNumber: string;

    @Column({ type: 'varchar', length: 255 })
    name: string;

    @Column({ type: 'varchar', length: 255, default: '', nullable: true })
    phone: string | null;

    @Column({ type: 'varchar', length: 255, default: '', nullable: true })
    email: string | null;

    @Column({ type: 'varchar', length: 255, default: '', nullable: true })
    address: string | null;

}
