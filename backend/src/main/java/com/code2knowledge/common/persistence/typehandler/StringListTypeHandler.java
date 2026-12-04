package com.code2knowledge.common.persistence.typehandler;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.*;
import java.util.List;
import org.apache.ibatis.type.BaseTypeHandler;
import org.apache.ibatis.type.JdbcType;

/** JSON字符串数组持久化转换；仅处理已验证的相对路径，不拼SQL、不执行包内类型。 */
public class StringListTypeHandler extends BaseTypeHandler<List<String>> {
    /** 固定JSON编解码器，不启用多态类型。 */
    private static final ObjectMapper JSON = new ObjectMapper();

    /**
     * @param statement 预编译语句
     * @param index 绑定位置
     * @param value 非null路径数组
     * @param type JDBC类型，允许null
     * @throws SQLException 编码失败；业务参数始终绑定
     */
    @Override
    public void setNonNullParameter(
            PreparedStatement statement, int index, List<String> value, JdbcType type)
            throws SQLException {
        try {
            statement.setString(index, JSON.writeValueAsString(value));
        } catch (Exception error) {
            throw new SQLException("路径范围编码失败");
        }
    }

    /**
     * @param result 查询结果
     * @param column 列名
     * @return 路径数组，数据库null返回空数组
     * @throws SQLException JSON格式损坏
     */
    @Override
    public List<String> getNullableResult(ResultSet result, String column) throws SQLException {
        return decode(result.getString(column));
    }

    /**
     * @param result 查询结果
     * @param column 列号
     * @return 路径数组，数据库null返回空数组
     * @throws SQLException JSON格式损坏
     */
    @Override
    public List<String> getNullableResult(ResultSet result, int column) throws SQLException {
        return decode(result.getString(column));
    }

    /**
     * @param statement 存储过程结果
     * @param column 列号
     * @return 路径数组，数据库null返回空数组
     * @throws SQLException JSON格式损坏
     */
    @Override
    public List<String> getNullableResult(CallableStatement statement, int column)
            throws SQLException {
        return decode(statement.getString(column));
    }

    /**
     * @param value 数据库JSON，允许null
     * @return 字符串数组，null转空数组
     * @throws SQLException 非数组或非法元素时拒绝
     */
    private List<String> decode(String value) throws SQLException {
        try {
            return value == null
                    ? java.util.Collections.emptyList()
                    : JSON.readValue(
                            value,
                            JSON.getTypeFactory()
                                    .constructCollectionType(List.class, String.class));
        } catch (Exception error) {
            throw new SQLException("路径范围读取失败");
        }
    }
}
