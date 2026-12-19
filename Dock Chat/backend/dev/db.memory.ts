// In-memory stand-in for MongoDB until M4. It replaces only the model calls the app makes,
// keeps real Mongoose schema validation, and loses all data on restart.
// It does NOT reproduce MongoDB query, index or concurrency behaviour.
import mongoose from 'mongoose';
import User from '../models/user.model.js';
import Project from '../models/project.model.js';

type Row = Record<string, any>;
const users: Row[] = [];
const projects: Row[] = [];

const same = (a: unknown, b: unknown) => String(a) === String(b);

function matches(row: Row, filter: Row = {}) {
    return Object.entries(filter).every(([key, expected]) => {
        const actual = row[key];
        if (expected && typeof expected === 'object' && '$ne' in expected) return !same(actual, expected.$ne);
        if (Array.isArray(actual)) return actual.some(item => same(item, expected));
        return same(actual, expected);
    });
}

function query(run: (options: { select?: string; populate?: string }) => unknown) {
    const options: { select?: string; populate?: string } = {};
    const chain = {
        select(value: string) { options.select = value; return chain; },
        populate(value: string) { options.populate = value; return chain; },
        then(resolve: (v: any) => unknown, reject?: (e: unknown) => unknown) {
            return Promise.resolve().then(() => run(options)).then(resolve, reject);
        },
    };
    return chain;
}

const toUser = (row: Row, withPassword = false) => {
    const copy = { ...row };
    if (!withPassword) delete copy.password;
    return User.hydrate(copy);
};
const toProject = (row: Row, populate?: string) => {
    if (populate !== 'users') return Project.hydrate(structuredClone({ ...row, _id: String(row._id), users: row.users.map(String) }));
    return { ...row, users: users.filter(u => row.users.some((id: unknown) => same(id, u._id))).map(u => toUser(u)) };
};

async function insert(Model: any, table: Row[], uniqueKey: string, data: Row) {
    const doc = new Model(data);
    await doc.validate();
    const row = doc.toObject();
    if (table.some(existing => existing[uniqueKey] === row[uniqueKey])) {
        throw Object.assign(new Error(`E11000 duplicate key error: ${uniqueKey}`), { code: 11000 });
    }
    table.push(row);
    return doc;
}

export function useMemoryDatabase() {
    (mongoose as any).connect = async () => mongoose;

    Object.assign(User, {
        create: (data: Row) => insert(User, users, 'email', data),
        findOne: (filter: Row) => query(({ select }) => {
            const row = users.find(r => matches(r, filter));
            return row ? toUser(row, select === '+password') : null;
        }),
        find: (filter: Row) => query(() => users.filter(r => matches(r, filter)).map(r => toUser(r))),
    });

    Object.assign(Project, {
        create: (data: Row) => insert(Project, projects, 'name', data),
        find: (filter: Row) => query(() => projects.filter(r => matches(r, filter)).map(r => toProject(r))),
        findById: (id: string) => query(() => {
            const row = projects.find(r => same(r._id, id));
            return row ? toProject(row) : null;
        }),
        findOne: (filter: Row) => query(({ populate }) => {
            const row = projects.find(r => matches(r, filter));
            return row ? toProject(row, populate) : null;
        }),
        findOneAndUpdate: (filter: Row, update: Row) => query(() => {
            const row = projects.find(r => matches(r, filter));
            if (!row) return null;
            const { $addToSet, ...fields } = update;
            Object.assign(row, structuredClone(fields));
            for (const id of $addToSet?.users?.$each ?? []) {
                if (!row.users.some((u: unknown) => same(u, id))) row.users.push(new mongoose.Types.ObjectId(String(id)));
            }
            return toProject(row);
        }),
    });
}
