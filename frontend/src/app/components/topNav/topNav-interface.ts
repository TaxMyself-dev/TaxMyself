export interface IMenuItem {
    label: string;
    icon?: string;
    routerLink?: string;
    queryParams?: Record<string, string>;
    styleClass?: string;
    command?: (event?: any) => void;
}