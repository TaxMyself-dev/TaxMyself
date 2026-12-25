import { FormBuilder } from '@angular/forms';
import { AdminPanelPage } from './admin-panel.page';
describe('AdminPanelPage',()=>{
  const page=(navigation: unknown = null)=>new AdminPanelPage(new FormBuilder(),{} as any,
    {getCurrentNavigation: () => navigation} as any,{} as any);
  it('returns from the webinar directly to content on browser Back',()=>{
    const previousNavigation = {finalUrl: '/admin-panel/webinar/2026'};
    expect(page({trigger:'popstate', previousNavigation}).selectedTab).toBe('content');
    expect(page({trigger:'imperative', previousNavigation}).selectedTab).toBe('clients-dashboard');
    expect(page().selectedTab).toBe('clients-dashboard');
  });
  it('retains administrative tools',()=>{
    const component=page();
    expect(component.tabs.map(tab=>tab.value)).toContain('catalog-management');
    expect(component.tabs.map(tab=>tab.value)).toContain('tax-file');
    expect(component.tabs.map(tab=>tab.value)).toContain('content');
    expect(component.catalogTabs.map(tab=>tab.value)).toEqual(['categories','cards']);
  });
  it('includes Feezback in the existing admin panel',()=>{
    const component=page();expect(component.tabs.map(tab=>tab.value)).toContain('feezback');
    component.onTabChange('feezback');expect(component.selectedTab).toBe('feezback');
  });
  it('moves AI chat and onboarding out of the admin panel',()=>{
    expect(page().tabs.map(tab=>tab.value)).not.toContain('ai-chat');
    expect(page().tabs.map(tab=>tab.value)).not.toContain('agent-onboarding');
  });
  it('switches existing panels and nested catalogs',()=>{
    const component=page();component.onTabChange('billing');expect(component.selectedTab).toBe('billing');
    component.onCatalogTabChange('cards');expect(component.selectedCatalogTab).toBe('cards');
    component.onCatalogTabChange('unknown');expect(component.selectedCatalogTab).toBe('categories');
  });
});
