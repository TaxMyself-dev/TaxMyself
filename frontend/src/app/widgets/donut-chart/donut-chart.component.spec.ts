import { TestBed } from '@angular/core/testing';
import { ThemeService } from '../../services/theme.service';
import { DonutChartComponent } from './donut-chart.component';

describe('DonutChartComponent', () => {
  it('updates the tooltip when the palette changes', () => {
    const theme = TestBed.inject(ThemeService);
    const previous = theme.preference();
    spyOn(Storage.prototype, 'setItem').and.stub();
    const chart = TestBed.runInInjectionContext(() => new DonutChartComponent());
    theme.select('light');
    const light = chart.chartOption();
    theme.select('dark');
    expect(chart.chartOption().tooltip).toEqual(jasmine.objectContaining({
      backgroundColor: theme.color('float'), borderColor: theme.color('line'),
    }));
    theme.select('light');
    expect((chart.chartOption().tooltip as any).backgroundColor).toBe((light.tooltip as any).backgroundColor);
    theme.select(previous);
  });
});
