import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';

/** Emitted only after a committed first period. Import failures cannot undo a payment. */
@Injectable()
export class TrialActivation extends Subject<string> {}
