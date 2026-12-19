export class AppError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}
export const notFound = () => new AppError(404, 'Not found');
export const forbidden = () => new AppError(403, 'You do not have permission to do that');
export const conflict = (message: string) => new AppError(409, message);
