import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { IonicModule } from '@ionic/angular';

import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';
import { SharedModule } from '../shared.module';
import { TransManagementComponent } from './trans-management.component';

describe('TransManagementComponent', () => {
  let component: TransManagementComponent;
  let fixture: ComponentFixture<TransManagementComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      imports: [IonicModule.forRoot(), SharedModule],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), MessageService]
    }).compileComponents();

    fixture = TestBed.createComponent(TransManagementComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }));

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
