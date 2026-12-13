using System.Reflection;
using System.Text.RegularExpressions;
using MessagePack;
using Newtonsoft.Json;
using Newtonsoft.Json.Serialization;
using Relewise.Client.DataTypes;
using Relewise.Client.DataTypes.Search.Facets.Queries;
using Relewise.Client.DataTypes.Search.Facets.Result;

// Run from packages/client. Only follow types reachable from actual SDK operations.
var assembly = typeof(DataValue).Assembly;
var types = assembly.GetTypes().ToLookup(t => t.Name);
var resolver = new DefaultContractResolver { NamingStrategy = new CamelCaseNamingStrategy() };
var settings = new JsonSerializerSettings { ContractResolver = resolver, NullValueHandling = NullValueHandling.Ignore };
var models = new Dictionary<string, Type>();
var visited = new HashSet<string>();
var contracts = new Dictionary<string, object>();
var names = new Dictionary<string, string>();
var groups = new Dictionary<string, List<string>>();
var clients = new Dictionary<string, SortedDictionary<string, string[]>>();
const string output = "src/serialization/generated";
Directory.CreateDirectory(output);

AddClient("tracking", "src/tracker.ts");
AddClient("search", "src/searcher.ts");
AddClient("recommendations", "src/recommender.ts");
AddClient("integrations", "../integrations/src/integrator.ts", "../integrations/src/dataAccessor.ts");
WriteContracts();
Fixtures.Write(settings);

void AddClient(string client, params string[] files)
{
    // Traverse independently so shared and recursive contracts are reachable from every client that needs them.
    visited.Clear();
    Visit(typeof(Multilingual));
    Visit(typeof(MultilingualCollection));
    Visit(typeof(MultiCurrency));
    Visit(typeof(DataObject));
    Visit(typeof(DataValue.DataValueTypes));
    var operations = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
    foreach (var file in files)
    {
        var source = File.ReadAllText(file);
        var calls = Regex.Matches(source, @"this\.request<(\w+),\s*(\w+)>\(\s*'(\w+)'");
        if (calls.Count == 0 || calls.Count != Regex.Count(source, @"this\.request\b"))
            throw new InvalidDataException($"Unrecognized request in {file}");
        foreach (Match call in calls)
        {
            var request = call.Groups[1].Value;
            var response = call.Groups[2].Value;
            if (request != call.Groups[3].Value)
                throw new InvalidDataException($"Unexpected operation name for {request}");
            var root = Visit(types[request].Single());
            operations.Add(request, response == "void" ? [root] : [root, Visit(types[response].Single())]);
        }
    }
    clients.Add(client, operations);
    foreach (var name in visited)
    {
        if (!groups.TryGetValue(name, out var users)) groups.Add(name, users = []);
        users.Add(client);
    }
}

string Visit(Type type)
{
    if (Nullable.GetUnderlyingType(type) is Type underlying) return Visit(underlying);
    if (type.IsArray) return "[]" + Visit(type.GetElementType()!);
    if (type.IsGenericType)
    {
        var generic = type.GetGenericTypeDefinition();
        var args = type.GetGenericArguments();
        if (generic == typeof(List<>)) return "[]" + Visit(args[0]);
        if (generic == typeof(Dictionary<,>) && args[0] == typeof(string)) return "{}" + Visit(args[1]);
        if (generic == typeof(KeyValuePair<,>) && args[0] == typeof(string)) return "pair:" + Visit(args[1]);
    }
    if (type.Assembly != assembly)
        return Type.GetTypeCode(type) switch
        {
            TypeCode.Boolean => "bool",
            TypeCode.String => "string",
            TypeCode.Decimal => "decimal",
            TypeCode.Double => "double",
            TypeCode.Single => "float",
            TypeCode.Int32 or TypeCode.Int64 or TypeCode.UInt16 or TypeCode.Byte => "int",
            _ when type == typeof(DateTimeOffset) => "date",
            _ when type == typeof(Guid) => "guid",
            _ => throw new NotSupportedException(type.ToString())
        };

    var model = TypeName(type);
    if (type == typeof(DataValue) || type == typeof(Money)) return model;
    // Private references only. The wire keys, discriminators and special formatter names stay unchanged.
    if (!names.TryGetValue(model, out var name))
    {
        name = model is "Multilingual" or "MultilingualCollection" or "MultiCurrency" or "DataObject" or "DataValueDataValueTypes"
            ? model : names.Count.ToString(System.Globalization.CultureInfo.InvariantCulture);
        names.Add(model, name);
    }
    if (models.TryGetValue(model, out var previous) && previous != type)
        throw new InvalidDataException($"Ambiguous name {model}");
    models[model] = type;
    if (!visited.Add(name)) return name;
    if (type.GetCustomAttribute<MessagePackFormatterAttribute>() != null)
        throw new NotSupportedException($"Custom formatter for {type}");

    var unions = type.GetCustomAttributes<UnionAttribute>(false).OrderBy(u => u.Key).ToArray();
    if (type == typeof(Facet))
    {
        // A facet without a registered result subtype is serialized as nil by the server.
        // Omit those request tags so the whole operation selects JSON before dispatch.
        var results = typeof(FacetResult).GetCustomAttributes<UnionAttribute>(false)
            .Select(u => u.SubType.Name).ToHashSet();
        unions = unions.Where(u => results.Contains(u.SubType.Name + "Result")).ToArray();
    }
    if (type.IsEnum)
        contracts[name] = new { values = Enum.GetNames(type).ToDictionary(n => n, n => Convert.ToInt32(Enum.Parse(type, n))) };
    else if (unions.Length > 0)
        contracts[name] = new { union = unions.ToDictionary(u => u.Key, u => new[] { Visit(u.SubType), u.SubType.FullName! }) };
    else
        contracts[name] = Fields(type);
    return name;
}

static string TypeName(Type type)
{
    // Match Swagger's names for nested and constructed generic types.
    var name = type.FullName!.Split('[')[0].Split('.').Last().Replace("+", "");
    if (name == "HighlightResultSnippetSnippetMatchMatchedWord") return "HighlightResultSnippetMatchMatchedWord";
    if (!type.IsGenericType) return name;
    var arguments = string.Concat(type.GenericTypeArguments.Select(TypeName));
    if (name.StartsWith("HighlightSettings`2"))
        return "HighlightSettings2" + arguments + name.Replace("`", "");
    return arguments + name.Split('`')[0];
}

List<object[]?> Fields(Type type)
{
    if (type.GetCustomAttribute<MessagePackObjectAttribute>() == null || type.IsAbstract ||
        type.GetFields().Any(f => f.IsDefined(typeof(KeyAttribute))))
        throw new NotSupportedException(type.ToString());
    var json = (JsonObjectContract)resolver.ResolveContract(type);
    var instance = type.GetConstructor(Type.EmptyTypes) != null ? Activator.CreateInstance(type) : null;
    var fields = new List<object[]?>();
    foreach (var property in type.GetProperties().Where(p => p.IsDefined(typeof(KeyAttribute)))
                 .OrderBy(p => p.GetCustomAttribute<KeyAttribute>()!.IntKey))
    {
        var key = property.GetCustomAttribute<KeyAttribute>()!.IntKey ?? throw new NotSupportedException(property.Name);
        var member = json.Properties.Single(p => p.UnderlyingName == property.Name);
        var formatter = property.GetCustomAttribute<MessagePackFormatterAttribute>();
        if (formatter != null && formatter.FormatterType.Name != "BackwardsCompatibleOrderChannelFormatter")
            throw new NotSupportedException($"{type}.{property.Name}");
        var fieldType = property.PropertyType;
        if (key < fields.Count) throw new InvalidDataException($"Duplicate or invalid key {key} on {type}");
        // Preserve gaps so the position in this table is the MessagePack slot.
        while (fields.Count < key) fields.Add(null);
        var field = new List<object> { member.Ignored ? "" : member.PropertyName!, Visit(fieldType) };
        // A missing JSON property retains the constructor's default. Every binary slot must be written.
        var value = instance != null ? property.GetValue(instance) :
            fieldType.IsValueType ? Activator.CreateInstance(fieldType) : null;
        if (value != null && !member.Ignored) field.Add(value);
        fields.Add(field.ToArray());
    }
    return fields;
}

void WriteContracts()
{
    var lines = new List<string> {
        "// Generated by npm run gen-messagepack. Do not edit.",
        "import type { Contracts, Registry } from '../schema';",
        "",
        "// Model names are used only for contract tests, outside the shipped bundle.",
        "export const modelNames: Record<string, string> = {"
    };
    foreach (var (model, name) in names)
        lines.Add($"    \"{name}\": \"{model}\",");
    lines.Add("};");

    // Keep each definition in one statically referenced group. Unused groups can be dropped by bundlers.
    var blocks = groups.GroupBy(pair => string.Join('_', pair.Value)).ToArray();
    foreach (var block in blocks)
    {
        lines.Add("");
        lines.Add($"const {block.Key}Types: Contracts = {{");
        foreach (var (key, _) in block)
            lines.Add($"    \"{key}\": {JsonConvert.SerializeObject(contracts[key], settings)},");
        lines.Add("};");
    }
    foreach (var (client, operations) in clients)
    {
        var used = blocks.Where(block => block.First().Value.Contains(client)).Select(block => block.Key + "Types");
        lines.Add("");
        lines.Add($"export const {client}: Registry = {{");
        lines.Add($"    contracts: /*#__PURE__*/ Object.assign({{}}, {string.Join(", ", used)}),");
        lines.Add("    operations: {");
        foreach (var (key, value) in operations)
            lines.Add($"        {key}: {JsonConvert.SerializeObject(value)},");
        lines.Add("    },");
        lines.Add("};");
    }
    File.WriteAllText($"{output}/contracts.ts", string.Join('\n', lines) + "\n");
}
